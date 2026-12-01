-- Foundfy ACT Step 1: record approved changes published outside Foundfy and verify them.
-- Additive. Constraint change only. No new tables or columns, no credentials, no connector.
--
-- Constraint change:
--   actions.status
--     was: prepared | awaiting_approval | approved | executed | cancelled | blocked
--     now: also published_externally
--
-- Provenance uses existing columns:
--   action_attempts.provider     'owner_published' | 'foundfy_manual'  (who published it)
--   action_attempts.artifact     {"publication":"external","reportedByOwnerId":...} (who reported it)
--   action_attempts.created_at   when it was reported (the verification boundary)
--   action_verifications.execution_attempt_id -> that attempt (ON DELETE RESTRICT)
--
-- Unchanged:
--   'executed' still means Foundfy applied the change through a connected adapter
--   open-action uniqueness (published_externally is not an open status)
--   Google disconnect deletes only prepared/awaiting_approval/approved actions
--   meta-description Git Execute path, VERIFY of executed actions, LEARN snapshots

alter table public.actions
  drop constraint if exists actions_status_check;

alter table public.actions
  add constraint actions_status_check
  check (status in (
    'prepared',
    'awaiting_approval',
    'approved',
    'executed',
    'published_externally',
    'cancelled',
    'blocked'
  ));

notify pgrst, 'reload schema';
