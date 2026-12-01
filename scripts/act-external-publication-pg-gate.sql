-- Local disposable Postgres gate for ACT Step 1 (029_act_external_publication.sql).
-- Not applied to production. Synthetic fixtures only (example.com hosts).
-- Loaded by scripts/act-external-publication-pg-gate.mjs after migrations 001-028.

create table if not exists act_gate_ids (
  k text primary key,
  v uuid not null
);

create or replace function act_gate_id(k text)
returns uuid
language sql
as $$
  select v from act_gate_ids where act_gate_ids.k = act_gate_id.k;
$$;

create or replace function act_gate_put(k text, v uuid)
returns void
language sql
as $$
  insert into act_gate_ids values (k, v) on conflict (k) do update set v = excluded.v;
$$;

-- One website with the full DECIDE/ACT provenance chain an approved action needs.
create or replace function act_gate_seed_website(p text)
returns void
language plpgsql
as $$
declare
  v_website uuid := gen_random_uuid();
  v_baseline uuid := gen_random_uuid();
  v_after uuid := gen_random_uuid();
  v_after2 uuid := gen_random_uuid();
  v_page uuid := gen_random_uuid();
  v_identity uuid := gen_random_uuid();
  v_token uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_model uuid := gen_random_uuid();
  v_goal uuid := gen_random_uuid();
  v_property uuid := gen_random_uuid();
  v_sync uuid := gen_random_uuid();
  v_run uuid := gen_random_uuid();
  v_meta_decision uuid := gen_random_uuid();
  v_title_decision uuid := gen_random_uuid();
  v_host text := p || '.example.com';
  v_url text := 'https://' || p || '.example.com/es/pagina';
begin
  insert into public.websites (id, url, hostname) values (v_website, 'https://' || v_host, v_host);
  insert into public.crawl_runs (id, website_id, seed_url, purpose, max_pages, status, pages_crawled, pages_discovered, started_at, completed_at)
  values
    (v_baseline, v_website, 'https://' || v_host, 'site_sample', 10, 'completed', 1, 1, now() - interval '3 days', now() - interval '3 days'),
    (v_after,    v_website, 'https://' || v_host, 'site_sample', 10, 'completed', 1, 1, now() - interval '1 day',  now() - interval '1 day'),
    (v_after2,   v_website, 'https://' || v_host, 'site_sample', 10, 'completed', 1, 1, now(), now());
  insert into public.pages (id, crawl_run_id, website_id, requested_url, final_url, title)
  values (v_page, v_baseline, v_website, v_url, v_url, 'Pagina');
  insert into public.google_identities (id, google_sub, email) values (v_identity, p || '-sub', p || '@example.com');
  insert into public.google_oauth_tokens (id, google_identity_id, refresh_token_ciphertext, scopes)
  values (v_token, v_identity, 'cipher', 'https://www.googleapis.com/auth/webmasters.readonly');
  insert into public.gsc_observe_owners (id, website_id, google_identity_id, google_oauth_token_id, status)
  values (v_owner, v_website, v_identity, v_token, 'google_connected');
  insert into public.site_models (id, website_id, source_crawl_run_id, understanding, evidence)
  values (v_model, v_website, v_baseline, '{}'::jsonb, '{}'::jsonb);
  insert into public.website_goals (id, website_id, primary_goal_type) values (v_goal, v_website, 'get_more_enquiries');
  insert into public.gsc_property_connections (id, website_id, observe_owner_id, google_identity_id, property_uri, property_type, status)
  values (v_property, v_website, v_owner, v_identity, 'sc-domain:' || v_host, 'domain', 'connected');
  insert into public.gsc_search_syncs (id, website_id, property_connection_id, period_start, period_end, status)
  values (v_sync, v_website, v_property, '2026-10-01', '2026-10-28', 'completed');
  insert into public.decision_runs (id, website_id, site_model_id, crawl_run_id, gsc_search_sync_id, goal_id, engine_version, status)
  values (v_run, v_website, v_model, v_baseline, v_sync, v_goal, 'decision_v1', 'completed');
  insert into public.decisions (id, decision_run_id, website_id, decision_type, title, explanation, rank, priority_band, confidence, scoring)
  values
    (v_meta_decision,  v_run, v_website, 'existing_demand_page_issue', 'Add description', 'Synthetic', 1, 'do_first', 'exact_match', '{}'::jsonb),
    (v_title_decision, v_run, v_website, 'existing_demand_page_issue', 'Fix title',       'Synthetic', 2, 'do_first', 'exact_match', '{}'::jsonb);

  perform act_gate_put(p || '_website', v_website);
  perform act_gate_put(p || '_baseline', v_baseline);
  perform act_gate_put(p || '_after', v_after);
  perform act_gate_put(p || '_after2', v_after2);
  perform act_gate_put(p || '_page', v_page);
  perform act_gate_put(p || '_owner', v_owner);
  perform act_gate_put(p || '_model', v_model);
  perform act_gate_put(p || '_goal', v_goal);
  perform act_gate_put(p || '_sync', v_sync);
  perform act_gate_put(p || '_run', v_run);
  perform act_gate_put(p || '_meta_decision', v_meta_decision);
  perform act_gate_put(p || '_title_decision', v_title_decision);
end;
$$;

-- Inserts one action for website p and returns its id.
create or replace function act_gate_action(p text, p_status text, p_field text default 'meta_description', p_decision text default 'meta')
returns uuid
language plpgsql
as $$
declare
  v_id uuid := gen_random_uuid();
  v_url text := 'https://' || p || '.example.com/es/pagina';
  v_decision uuid;
  v_run uuid := act_gate_id(p || '_run');
begin
  -- 'fresh' gives the action its own Decision run (open actions are unique per Decision,
  -- and Decision ranks are 1-5 per run).
  if p_decision = 'fresh' then
    v_decision := gen_random_uuid();
    v_run := gen_random_uuid();
    insert into public.decision_runs (id, website_id, site_model_id, crawl_run_id, gsc_search_sync_id, goal_id, engine_version, status)
    values (v_run, act_gate_id(p || '_website'), act_gate_id(p || '_model'), act_gate_id(p || '_baseline'), act_gate_id(p || '_sync'), act_gate_id(p || '_goal'), 'decision_v1', 'completed');
    insert into public.decisions (id, decision_run_id, website_id, decision_type, title, explanation, rank, priority_band, confidence, scoring)
    values (v_decision, v_run, act_gate_id(p || '_website'), 'existing_demand_page_issue', 'Fresh', 'Synthetic', 1, 'do_first', 'exact_match', '{}'::jsonb);
  else
    v_decision := act_gate_id(p || '_' || p_decision || '_decision');
  end if;

  insert into public.actions (
    id, website_id, decision_id, decision_run_id, owner_id, action_type, target_page_id, target_page_url,
    field, proposed_value, mutation_spec, crawl_run_id, gsc_sync_id, site_model_id, goal_id, status,
    approved_by_owner_id, approved_at
  ) values (
    v_id, act_gate_id(p || '_website'), v_decision, v_run,
    act_gate_id(p || '_owner'),
    case when p_field = 'title' then 'update_page_title' else 'update_meta_description' end,
    act_gate_id(p || '_page'), v_url, p_field, 'Valor aprobado',
    jsonb_build_object('targetUrl', v_url, 'field', p_field, 'before', null, 'after', 'Valor aprobado'),
    act_gate_id(p || '_baseline'), act_gate_id(p || '_sync'), act_gate_id(p || '_model'), act_gate_id(p || '_goal'),
    p_status,
    case when p_status in ('approved', 'executed', 'published_externally') then act_gate_id(p || '_owner') end,
    case when p_status in ('approved', 'executed', 'published_externally') then now() - interval '2 days' end
  );
  return v_id;
end;
$$;

-- Aggregate, non-PII state of the ACT tables for website p.
create or replace function act_gate_state(p text)
returns jsonb
language sql
as $$
  with w as (select act_gate_id(p || '_website') as id)
  select jsonb_build_object(
    'actions', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.actions where website_id = (select id from w) group by status) s), '{}'::jsonb),
    'attempts', (select count(*) from public.action_attempts a join public.actions x on x.id = a.action_id where x.website_id = (select id from w)),
    'external_attempts', (select count(*) from public.action_attempts a join public.actions x on x.id = a.action_id where x.website_id = (select id from w) and a.provider in ('owner_published', 'foundfy_manual') and a.artifact->>'publication' = 'external'),
    'reporters_resolvable', (select count(*) from public.action_attempts a join public.actions x on x.id = a.action_id join public.gsc_observe_owners o on o.id = (a.artifact->>'reportedByOwnerId')::uuid where x.website_id = (select id from w) and a.artifact->>'publication' = 'external'),
    'verifications', (select count(*) from public.action_verifications where website_id = (select id from w))
  );
$$;
