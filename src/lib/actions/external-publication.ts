// ACT Step 1: approved changes published outside Foundfy (by the owner, or by
// Foundfy by hand) are recorded as a report, then verified against crawl evidence.
// A report never counts as verification. This is not a CMS connector: Foundfy does
// not publish anything here.
import { evaluatePersistedManualSeoRegression } from "@/lib/regression-safety/load";
import { DEFAULT_PRESERVE_FIELDS } from "@/lib/regression-safety/observe";
import type {
  ExpectedFieldChange,
  RegressionSafetyField,
  RegressionSafetyReport,
} from "@/lib/regression-safety/types";
import {
  EXTERNAL_PUBLICATION_PROVIDERS,
  externalPublicationIdempotencyKey,
} from "./config";
import {
  findActionAttemptByIdempotencyKey,
  findLatestCompletedCrawlAfter,
  findLatestVerificationForAction,
  findSuccessfulExecuteAttempt,
  findVerificationByIdempotency,
  insertActionVerification,
  listPagesForCrawlRun,
  listVisibleActionsForWebsite,
  type VerificationCrawlSnapshot,
} from "./db";
import { pageUrlsEquivalent, pageWasFetchedSuccessfully } from "./verification";
import {
  ActionError,
  EXTERNAL_PUBLISHERS,
  type ActionAttemptRecord,
  type ActionPublicationView,
  type ActionRecord,
  type ActionVerificationEvidenceSnapshot,
  type ActionVerificationRecord,
  type ActionVerificationStatus,
  type ActionVerificationView,
  type ExternalPublisher,
} from "./types";

export function isExternalPublisher(value: unknown): value is ExternalPublisher {
  return typeof value === "string" && (EXTERNAL_PUBLISHERS as readonly string[]).includes(value);
}

export function providerForPublisher(publishedBy: ExternalPublisher): string {
  return EXTERNAL_PUBLICATION_PROVIDERS[publishedBy];
}

export function publisherForProvider(provider: string | null): ExternalPublisher | null {
  if (provider === EXTERNAL_PUBLICATION_PROVIDERS.owner) {
    return "owner";
  }
  if (provider === EXTERNAL_PUBLICATION_PROVIDERS.foundfy_manual) {
    return "foundfy_manual";
  }
  return null;
}

export function isExternalPublicationAttempt(
  action: Pick<ActionRecord, "id">,
  attempt: ActionAttemptRecord | null,
): attempt is ActionAttemptRecord {
  return Boolean(
    attempt &&
      attempt.actionId === action.id &&
      attempt.result === "success" &&
      publisherForProvider(attempt.provider) &&
      attempt.artifact?.publication === "external",
  );
}

export async function findExternalPublicationAttempt(
  action: Pick<ActionRecord, "id">,
): Promise<ActionAttemptRecord | null> {
  const attempt = await findActionAttemptByIdempotencyKey(
    externalPublicationIdempotencyKey(action.id),
  );
  return isExternalPublicationAttempt(action, attempt) ? attempt : null;
}

// The verification boundary: only crawls completed after the report can verify it.
export function reportedAtOf(attempt: Pick<ActionAttemptRecord, "finishedAt" | "createdAt">): string {
  return attempt.finishedAt ?? attempt.createdAt;
}

export async function publicationViewFor(action: ActionRecord): Promise<ActionPublicationView | null> {
  if (action.status !== "published_externally") {
    return null;
  }

  const attempt = await findExternalPublicationAttempt(action);
  const publishedBy = attempt ? publisherForProvider(attempt.provider) : null;
  if (!attempt || !publishedBy) {
    return null;
  }

  return { publishedBy, reportedAt: reportedAtOf(attempt) };
}

export function verificationStatusForVerdict(
  verdict: RegressionSafetyReport["verdict"],
): ActionVerificationStatus {
  if (verdict === "pass") {
    return "verified";
  }
  if (verdict === "fail") {
    return "not_verified";
  }
  // Missing or unreliable evidence is never treated as ABSENT.
  return "inconclusive";
}

const FIELD_NAMES: Record<string, string> = {
  title: "page title",
  meta_description: "meta description",
  canonical: "canonical URL",
  robots_meta: "robots meta tag",
  og_image: "Open Graph image",
  og_image_alt: "Open Graph image alt text",
  twitter_image: "Twitter image",
  twitter_image_alt: "Twitter image alt text",
  twitter_card: "Twitter card",
};

function regressionFieldFor(field: ActionRecord["field"]): RegressionSafetyField {
  return field === "title" ? "title" : "meta_description";
}

// Same contract as the operator regression check: everything it preserves by
// default, minus the field this action changes.
export function externalPublicationPreserveFields(
  field: ActionRecord["field"],
): RegressionSafetyField[] {
  const changed = regressionFieldFor(field);
  return DEFAULT_PRESERVE_FIELDS.filter((preserved) => preserved !== changed);
}

/**
 * Other changes on the same page that are approved AND have publication evidence
 * (an external publication report, or a successful adapter execution). They are
 * only candidates: the regression comparison accepts a changed field only when its
 * live value equals the approved value; any other change is still a regression.
 * Each action is still verified on its own.
 */
export async function approvedConcurrentChangesFor(
  action: ActionRecord,
): Promise<Array<ExpectedFieldChange & { actionId: string }>> {
  const others = await listVisibleActionsForWebsite(action.websiteId);
  const changes: Array<ExpectedFieldChange & { actionId: string }> = [];
  for (const other of others) {
    const after = other.mutationSpec.after;
    if (
      other.id === action.id ||
      other.websiteId !== action.websiteId ||
      other.field === action.field ||
      !after ||
      !pageUrlsEquivalent(other.targetPageUrl, action.targetPageUrl)
    ) {
      continue;
    }

    const evidence =
      other.status === "published_externally"
        ? await findExternalPublicationAttempt(other)
        : other.status === "executed"
          ? await findSuccessfulExecuteAttempt(other.id)
          : null;
    if (!evidence || evidence.actionId !== other.id || evidence.result !== "success") {
      continue;
    }

    changes.push({
      actionId: other.id,
      url: action.targetPageUrl,
      field: regressionFieldFor(other.field),
      after,
    });
  }
  return changes;
}

export function externalVerificationReason(report: RegressionSafetyReport): string | null {
  if (report.verdict === "pass") {
    return null;
  }

  if (report.verdict === "fail") {
    const failed = report.checks.find((check) => check.result === "fail");
    if (failed?.role === "preserve") {
      return `The ${FIELD_NAMES[failed.field] ?? failed.field} on this page changed after publication.`;
    }
    if (failed?.outcome === "removed") {
      return `The approved ${FIELD_NAMES[failed.field] ?? "value"} is not on the live page.`;
    }
    return `The live ${FIELD_NAMES[failed?.field ?? ""] ?? "value"} does not match the approved change.`;
  }

  if (report.urls.some((url) => !url.matched)) {
    return "Foundfy did not capture this page in both scans, so it cannot confirm the change yet.";
  }
  if (report.checks.some((check) => check.outcome === "unknown")) {
    return "One of the compared scans did not record every page detail Foundfy checks (such as social image tags), so it cannot confirm the change yet.";
  }
  return "Foundfy could not compare this page reliably in the latest scan.";
}

function compactEvidence(input: {
  report: RegressionSafetyReport;
  crawl: VerificationCrawlSnapshot;
  page: { id: string; requestedUrl: string; finalUrl: string; statusCode: number | null } | null;
  concurrent: Array<{ actionId: string; field: string }>;
}): ActionVerificationEvidenceSnapshot {
  const { report, crawl, page } = input;
  return {
    concurrentApprovedChanges: input.concurrent.slice(0, 4),
    kind: "external_publication",
    verdict: report.verdict,
    baselineCrawlId: report.baselineCrawlId,
    crawlRunId: crawl.id,
    crawlCompletedAt: crawl.completedAt,
    pageId: page?.id ?? null,
    requestedUrl: page?.requestedUrl ?? null,
    finalUrl: page?.finalUrl ?? null,
    statusCode: page?.statusCode ?? null,
    fetchedSuccessfully: page ? pageWasFetchedSuccessfully(page.statusCode) : false,
    summary: report.summary.slice(0, 300),
    reason: externalVerificationReason(report),
    checks: report.checks.slice(0, 12).map((check) => ({
      field: check.field,
      role: check.role,
      outcome: check.outcome,
      result: check.result,
    })),
  };
}

export async function externalVerificationViewFor(
  action: ActionRecord,
): Promise<ActionVerificationView | null> {
  if (action.status !== "published_externally") {
    return null;
  }

  const expectedValue = action.mutationSpec.after;
  const attempt = await findExternalPublicationAttempt(action);
  if (!attempt) {
    return {
      state: "fresh_crawl_required",
      canCheck: false,
      expectedValue,
      observedValue: null,
      verifiedAt: null,
      crawlRunId: null,
      crawlCompletedAt: null,
      reason: null,
    };
  }

  const latestAny = await findLatestVerificationForAction(action.id);
  const latest = latestAny?.executionAttemptId === attempt.id ? latestAny : null;
  const qualifyingCrawl = await findLatestCompletedCrawlAfter({
    websiteId: action.websiteId,
    afterIso: reportedAtOf(attempt),
  });

  if (!qualifyingCrawl) {
    return {
      state: latest ? latest.status : "fresh_crawl_required",
      canCheck: false,
      expectedValue,
      observedValue: latest?.observedValue ?? null,
      verifiedAt: latest?.verifiedAt ?? null,
      crawlRunId: latest?.crawlRunId ?? null,
      crawlCompletedAt: latest?.evidenceSnapshot.crawlCompletedAt ?? null,
      reason: latest?.evidenceSnapshot.reason ?? null,
    };
  }

  if (!latest) {
    return {
      state: "ready",
      canCheck: true,
      expectedValue,
      observedValue: null,
      verifiedAt: null,
      crawlRunId: qualifyingCrawl.id,
      crawlCompletedAt: qualifyingCrawl.completedAt,
      reason: null,
    };
  }

  return {
    state: latest.status,
    canCheck: latest.crawlRunId !== qualifyingCrawl.id,
    expectedValue: latest.expectedValue,
    observedValue: latest.observedValue,
    verifiedAt: latest.verifiedAt,
    crawlRunId: latest.crawlRunId,
    crawlCompletedAt: latest.evidenceSnapshot.crawlCompletedAt ?? qualifyingCrawl.completedAt,
    reason: latest.evidenceSnapshot.reason ?? null,
  };
}

// Caller has already checked owner authorization and loaded the action by website.
export async function verifyExternalPublication(
  action: ActionRecord,
): Promise<ActionVerificationRecord> {
  if (action.status !== "published_externally") {
    throw new ActionError("not_executed", "Report this change as published before verifying it.");
  }

  const attempt = await findExternalPublicationAttempt(action);
  if (!attempt) {
    throw new ActionError("not_executed", "Foundfy has no publication report for this change.");
  }

  const expected = action.mutationSpec.after;
  if (!expected) {
    throw new ActionError("empty_proposed_value", "This change has no approved value to verify.", 400);
  }

  const crawl = await findLatestCompletedCrawlAfter({
    websiteId: action.websiteId,
    afterIso: reportedAtOf(attempt),
  });
  if (!crawl) {
    throw new ActionError(
      "fresh_crawl_required",
      "Run a new scan to verify that this change is live.",
    );
  }

  const existing = await findVerificationByIdempotency({
    actionId: action.id,
    executionAttemptId: attempt.id,
    crawlRunId: crawl.id,
  });
  if (existing) {
    return existing;
  }

  const field = regressionFieldFor(action.field);
  const concurrent = await approvedConcurrentChangesFor(action);
  const report = await evaluatePersistedManualSeoRegression({
    websiteId: action.websiteId,
    baselineCrawlId: action.crawlRunId,
    verificationCrawlId: crawl.id,
    urls: [action.targetPageUrl],
    expectedChanges: [{ url: action.targetPageUrl, field, after: expected }],
    preserveFields: externalPublicationPreserveFields(action.field),
    // Documented differences from the operator check: on external CMS sites the
    // og/twitter descriptions are independent fields, so they are not required to
    // equal the approved meta; and whitespace runs render identically in HTML.
    checkRelatedDescriptions: false,
    collapseWhitespace: true,
    approvedConcurrentChanges: concurrent.map(({ url, field: changed, after }) => ({
      url,
      field: changed,
      after,
    })),
  });

  const pages = await listPagesForCrawlRun(crawl.id);
  const page =
    pages.find(
      (candidate) =>
        pageUrlsEquivalent(candidate.requestedUrl, action.targetPageUrl) ||
        pageUrlsEquivalent(candidate.finalUrl, action.targetPageUrl),
    ) ?? null;
  const expectedCheck = report.checks.find(
    (check) => check.role === "expected_change" && check.field === field,
  );

  return insertActionVerification({
    actionId: action.id,
    websiteId: action.websiteId,
    executionAttemptId: attempt.id,
    crawlRunId: crawl.id,
    targetPageId: page?.id ?? null,
    status: verificationStatusForVerdict(report.verdict),
    expectedValue: expected,
    observedValue: expectedCheck?.after.value ?? null,
    evidenceSnapshot: compactEvidence({
      report,
      crawl,
      page,
      concurrent: concurrent.map(({ actionId, field: changed }) => ({ actionId, field: changed })),
    }),
    verificationType: action.actionType,
  });
}
