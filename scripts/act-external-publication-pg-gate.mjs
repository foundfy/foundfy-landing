#!/usr/bin/env node
// Local disposable PostgreSQL 17 gate for ACT Step 1 (029_act_external_publication.sql).
// Not applied to production. Synthetic fixtures only.
//
//   node scripts/act-external-publication-pg-gate.mjs
//
// 1. Applies migrations 001-028 (production schema before 029) to a throwaway container.
// 2. Shows 028 rejects 'published_externally' and seeds legacy ACT rows.
// 3. Applies 029 the way production would: one transaction, lock_timeout 5s, exact file.
// 4. Replays the statements the app issues (one PostgREST call per statement):
//      lifecycle.reportExternalPublication  insert action_attempts + update actions (CAS)
//      external-publication.verify...       insert action_verifications
//      google-privacy (disconnect)          delete open actions (b) + scrub evidence (d)
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const container = "foundfy-act-external-publication-pg-gate";
const image = "postgres:17-alpine";
const sqlFile = path.join(root, "scripts/act-external-publication-pg-gate.sql");
const migrationDir = path.join(root, "supabase/migrations");
const migration029 = "029_act_external_publication.sql";
const results = [];

function log(message) {
  process.stdout.write(`${message}\n`);
}

function dockerAvailable() {
  try {
    execFileSync("docker", ["info"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], ...options });
}

function psql(sql) {
  return run("docker", [
    "exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres",
    "-v", "ON_ERROR_STOP=1", "-q", "-At", "-c", sql,
  ]).trim();
}

function psqlInput(input) {
  return run(
    "docker",
    ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-f", "-"],
    { input },
  );
}

function tryPsql(sql) {
  try {
    return { ok: true, out: psql(sql) };
  } catch (error) {
    return { ok: false, out: String(error?.stderr ?? error?.message ?? error).trim() };
  }
}

function sleep(ms) {
  execFileSync("sleep", [String(ms / 1000)]);
}

function waitForPostgres() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      psql("select 1;");
      return;
    } catch {
      sleep(500);
    }
  }
  throw new Error("Postgres did not become ready");
}

function migrationFiles() {
  return readdirSync(migrationDir)
    .filter((name) => name.endsWith(".sql"))
    .sort((left, right) => left.localeCompare(right, "en"));
}

function check(test, ok, detail = "") {
  results.push({ test, status: ok ? "PASS" : "FAIL" });
  log(`${ok ? "PASS" : "FAIL"}  ${test}${ok ? "" : `  -- ${detail}`}`);
}

const id = (key) => psql(`select act_gate_id('${key}');`);
const state = (p) => JSON.parse(psql(`select act_gate_state('${p}');`));
const action = (p, status, field = "meta_description", decision = "meta") =>
  psql(`select act_gate_action('${p}', '${status}', '${field}', '${decision}');`);

// Mirrors db.insertActionAttempt for an external publication report.
function reportAttemptSql(actionId, ownerId, provider, attemptNumber = 1) {
  return `insert into action_attempts (action_id, attempt_number, idempotency_key, provider, result, error_code, artifact, created_at, finished_at)
    values ('${actionId}', ${attemptNumber}, '${actionId}:external-publication', '${provider}', 'success', null,
      jsonb_build_object('publication', 'external', 'reportedByOwnerId', '${ownerId}'), now(), now())
    returning id;`;
}

// Mirrors db.updateAction (compare-and-set on website and expected status).
function publishSql(actionId, websiteId) {
  return `update actions set status = 'published_externally', updated_at = now()
    where id = '${actionId}' and website_id = '${websiteId}' and status in ('approved') returning id;`;
}

// Mirrors db.insertActionVerification.
function verificationSql({ actionId, websiteId, attemptId, crawlId, type, status }) {
  return `insert into action_verifications (action_id, website_id, execution_attempt_id, crawl_run_id, target_page_id, verification_type, status, expected_value, observed_value, evidence_snapshot, verified_at, created_at)
    values ('${actionId}', '${websiteId}', '${attemptId}', '${crawlId}', null, '${type}', '${status}', 'Valor aprobado', 'Valor aprobado',
      '{"kind":"external_publication","verdict":"pass"}'::jsonb, ${status === "verified" ? "now()" : "null"}, now())
    returning id;`;
}

// Mirrors google-privacy.removeGoogleDerivedOwnerDataForWebsite steps that touch ACT.
function disconnect(websiteId) {
  const steps = [
    ["b", `delete from actions where website_id = '${websiteId}' and status in ('prepared', 'awaiting_approval', 'approved')`],
    ["c", `delete from action_learning_snapshots where website_id = '${websiteId}'`],
    ["d", `update action_evidence_refs set snapshot = '{}'::jsonb where action_id in (select id from actions where website_id = '${websiteId}') and kind in ('gsc_evidence', 'gsc_sync')`],
  ];
  for (const [step, sql] of steps) {
    const result = tryPsql(sql);
    if (!result.ok) {
      return { ok: false, step, error: result.out.split("\n")[0] };
    }
  }
  return { ok: true };
}

function scenarios() {
  const legacyStatuses = ["prepared", "awaiting_approval", "approved", "executed", "cancelled", "blocked"];

  // 0. Before 029: the new status is rejected; legacy rows exist in every old status.
  psql("select act_gate_seed_website('legacy');");
  const rejected = tryPsql("select act_gate_action('legacy', 'published_externally');");
  check("pre_029_rejects_published_externally", !rejected.ok && /actions_status_check/.test(rejected.out), rejected.out);
  const legacyIds = Object.fromEntries(
    legacyStatuses.map((status) => [status, action("legacy", status, "meta_description", "fresh")]),
  );
  const githubAttempt = psql(`insert into action_attempts (action_id, attempt_number, idempotency_key, provider, result, artifact)
    values ('${legacyIds.executed}', 1, '${legacyIds.executed}:github:execute', 'github', 'success', '{"provider":"github"}'::jsonb) returning id;`);
  psql(verificationSql({
    actionId: legacyIds.executed, websiteId: id("legacy_website"), attemptId: githubAttempt,
    crawlId: id("legacy_after"), type: "update_meta_description", status: "verified",
  }));
  const legacyBefore = JSON.stringify(state("legacy"));

  // 1. Apply 029 exactly as production would.
  const fileText = readFileSync(path.join(migrationDir, migration029), "utf8");
  const sha = createHash("sha256").update(fileText).digest("hex");
  log(`029 sha256 ${sha}`);
  let applied = { ok: true, out: "" };
  try {
    psqlInput(`begin;\nset local lock_timeout = '5s';\n${fileText}\ncommit;\n`);
  } catch (error) {
    applied = { ok: false, out: String(error?.stderr ?? error) };
  }
  check("migration_029_applies_in_one_transaction", applied.ok, applied.out);
  check("legacy_rows_unchanged_after_029", JSON.stringify(state("legacy")) === legacyBefore, JSON.stringify({ legacyBefore, after: state("legacy") }));
  check(
    "existing_github_execution_and_verification_intact",
    psql(`select count(*) from actions a join action_attempts t on t.action_id = a.id join action_verifications v on v.execution_attempt_id = t.id where a.id = '${legacyIds.executed}' and a.status = 'executed' and t.provider = 'github';`) === "1",
  );

  // 2. Constraint accepts the new status and every old one, and nothing else.
  psql("select act_gate_seed_website('pilot');");
  const accepted = tryPsql("select act_gate_action('pilot', 'published_externally');");
  const bogus = ["verified", "published", "owner_published"].map((status) => tryPsql(`select act_gate_action('pilot', '${status}');`));
  check("constraint_accepts_published_externally", accepted.ok, accepted.out);
  check("constraint_rejects_unknown_statuses", bogus.every((result) => !result.ok && /actions_status_check/.test(result.out)), JSON.stringify(bogus));
  psql(`delete from actions where id = '${accepted.out}';`);

  // 3. Report: provenance on the attempt, idempotent key, compare-and-set status.
  const website = id("pilot_website");
  const owner = id("pilot_owner");
  const meta = action("pilot", "approved");
  const attempt = tryPsql(reportAttemptSql(meta, owner, "owner_published"));
  check("report_records_publisher_and_reporter", attempt.ok, attempt.out);
  const duplicate = tryPsql(reportAttemptSql(meta, owner, "foundfy_manual", 2));
  check("report_is_idempotent_by_key", !duplicate.ok && /action_attempts_idempotency_key_unique/.test(duplicate.out), duplicate.out);
  const first = tryPsql(publishSql(meta, website));
  const second = tryPsql(publishSql(meta, website));
  check("publish_is_compare_and_set", first.ok && first.out === meta && second.ok && second.out === "", JSON.stringify({ first, second }));
  const crossWebsite = tryPsql(publishSql(action("pilot", "approved", "meta_description", "title"), id("legacy_website")));
  check("publish_is_scoped_to_website", crossWebsite.ok && crossWebsite.out === "", JSON.stringify(crossWebsite));
  psql(`delete from actions where website_id = '${website}' and status = 'approved';`);
  const reporter = psql(`select (artifact->>'reportedByOwnerId') = '${owner}' and provider = 'owner_published' from action_attempts where id = '${attempt.out}';`);
  check("reporter_identity_and_publisher_persisted", reporter === "t", reporter);
  check("approved_value_and_approval_provenance_unchanged", psql(`select proposed_value = 'Valor aprobado' and mutation_spec->>'after' = 'Valor aprobado' and approved_by_owner_id = '${owner}' and approved_at is not null from actions where id = '${meta}';`) === "t");

  // 4. Verification: anchored to the report, unique per crawl, append-only across crawls.
  const verifyArgs = { actionId: meta, websiteId: website, attemptId: attempt.out, type: "update_meta_description" };
  const v1 = tryPsql(verificationSql({ ...verifyArgs, crawlId: id("pilot_after"), status: "not_verified" }));
  const v1again = tryPsql(verificationSql({ ...verifyArgs, crawlId: id("pilot_after"), status: "verified" }));
  const v2 = tryPsql(verificationSql({ ...verifyArgs, crawlId: id("pilot_after2"), status: "verified" }));
  check("verification_anchors_to_report_attempt", v1.ok, v1.out);
  check("verification_unique_per_report_and_crawl", !v1again.ok && /action_verifications_action_attempt_crawl_unique/.test(v1again.out), v1again.out);
  check("verification_history_is_append_only", v2.ok && psql(`select count(*) from action_verifications where action_id = '${meta}';`) === "2", JSON.stringify(v2));
  const title = action("pilot", "approved", "title", "title");
  const titleAttempt = psql(reportAttemptSql(title, owner, "foundfy_manual"));
  psql(publishSql(title, website));
  const titleVerification = tryPsql(verificationSql({ actionId: title, websiteId: website, attemptId: titleAttempt, crawlId: id("pilot_after"), type: "update_page_title", status: "inconclusive" }));
  check("title_verification_type_allowed", titleVerification.ok, titleVerification.out);
  const deleteAttempt = tryPsql(`delete from action_attempts where id = '${attempt.out}';`);
  check("report_attempt_cannot_be_deleted_under_a_verification", !deleteAttempt.ok && /action_verifications_execution_attempt_id_fkey/.test(deleteAttempt.out), deleteAttempt.out);

  // 5. Open-action uniqueness: a published change does not block the next one; open ones stay unique.
  const next = tryPsql("select act_gate_action('pilot', 'approved');");
  const twin = tryPsql("select act_gate_action('pilot', 'approved');");
  check("published_change_does_not_block_a_new_open_action", next.ok, next.out);
  check("open_action_uniqueness_still_enforced", !twin.ok && /actions_open_decision_type_field_idx/.test(twin.out), twin.out);

  // 6. Google disconnect keeps reported publications and their history, per website only.
  psql("select act_gate_seed_website('other');");
  const otherAction = action("other", "approved");
  const otherAttempt = psql(reportAttemptSql(otherAction, id("other_owner"), "owner_published"));
  psql(publishSql(otherAction, id("other_website")));
  psql(verificationSql({ actionId: otherAction, websiteId: id("other_website"), attemptId: otherAttempt, crawlId: id("other_after"), type: "update_meta_description", status: "verified" }));
  const otherBefore = JSON.stringify(state("other"));
  const cleaned = disconnect(website);
  const after = state("pilot");
  check(
    "disconnect_keeps_published_externally_history",
    cleaned.ok &&
      JSON.stringify(after.actions) === JSON.stringify({ published_externally: 2 }) &&
      after.external_attempts === 2 && after.verifications === 3,
    JSON.stringify({ cleaned, after }),
  );
  check("disconnect_does_not_touch_other_websites", JSON.stringify(state("other")) === otherBefore, JSON.stringify({ otherBefore, otherAfter: state("other") }));
  const repeat = disconnect(website);
  check("repeated_disconnect_is_safe", repeat.ok && JSON.stringify(state("pilot")) === JSON.stringify(after), JSON.stringify(repeat));

  // 7. Owner revocation keeps the reporter resolvable; owners cannot be deleted under ACT rows.
  psql(`update gsc_observe_owners set status = 'revoked', revoked_at = now() where id = '${owner}';`);
  const ownerDelete = tryPsql(`delete from gsc_observe_owners where id = '${owner}';`);
  check("owner_row_protected_while_referenced", !ownerDelete.ok && /violates foreign key constraint/.test(ownerDelete.out), ownerDelete.out);
  check("reporters_resolvable_after_revoke", state("pilot").reporters_resolvable === 2, JSON.stringify(state("pilot")));

  // 8. Re-applying 029 is harmless; reverting the constraint is refused once the status is used.
  const settled = JSON.stringify(state("pilot"));
  const reapply = tryPsql(fileText.replace(/--[^\n]*\n/g, "\n"));
  check("migration_029_reapply_is_idempotent", reapply.ok && JSON.stringify(state("pilot")) === settled, reapply.out);
  const revert = tryPsql(`begin;
    alter table actions drop constraint actions_status_check;
    alter table actions add constraint actions_status_check check (status in ('prepared','awaiting_approval','approved','executed','cancelled','blocked'));
    rollback;`);
  check("constraint_revert_refused_once_used", !revert.ok && /check constraint "actions_status_check"/.test(revert.out), revert.out);

  // 9. Website deletion behaves the same for executed and published histories (unchanged by 029).
  const deleteLegacy = tryPsql(`begin; delete from websites where id = '${id("legacy_website")}'; rollback;`);
  const deleteOther = tryPsql(`begin; delete from websites where id = '${id("other_website")}'; rollback;`);
  check(
    "website_delete_outcome_matches_existing_executed_history",
    deleteLegacy.ok === deleteOther.ok,
    JSON.stringify({ deleteLegacy, deleteOther }),
  );
  log(`INFO  website_delete executed_history=${deleteLegacy.ok ? "ok" : deleteLegacy.out.split("\n")[0]} published_history=${deleteOther.ok ? "ok" : deleteOther.out.split("\n")[0]}`);
}

async function main() {
  if (!dockerAvailable()) {
    log("ACT_EXTERNAL_PUBLICATION_PG_GATE_BLOCKER=docker CLI/daemon not available");
    process.exit(2);
  }

  try {
    try {
      run("docker", ["rm", "-f", container]);
    } catch {
      // ignore missing container
    }
    run("docker", ["run", "-d", "--rm", "--name", container, "-e", "POSTGRES_PASSWORD=postgres", image]);
    waitForPostgres();
    psql(`
      do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;
      do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
      do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
    `);
    const before029 = migrationFiles().filter((name) => name < migration029);
    for (const name of before029) {
      psqlInput(readFileSync(path.join(migrationDir, name), "utf8"));
    }
    log(`APPLIED ${before029.length} migrations (001-028) on PostgreSQL ${psql("select current_setting('server_version');")}`);
    psqlInput(readFileSync(sqlFile, "utf8"));
    scenarios();
    const failed = results.filter((result) => result.status !== "PASS");
    log("ACT_EXTERNAL_PUBLICATION_PG_GATE_RESULTS");
    log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length }));
    process.exitCode = failed.length === 0 ? 0 : 1;
  } catch (error) {
    log(`ACT_EXTERNAL_PUBLICATION_PG_GATE_ERROR=${error instanceof Error ? error.message : String(error)}`);
    if (error && typeof error === "object" && "stderr" in error) {
      log(String(error.stderr));
    }
    process.exitCode = 1;
  } finally {
    try {
      run("docker", ["rm", "-f", container]);
    } catch {
      // ignore
    }
  }
}

await main();
