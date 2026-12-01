export const META_DESCRIPTION_MAX_LENGTH = 320;
export const TITLE_MAX_LENGTH = META_DESCRIPTION_MAX_LENGTH;
export const ACTION_PROPOSED_VALUE_MAX_LENGTH = META_DESCRIPTION_MAX_LENGTH;

export const ACTION_VERIFICATION_PLAN =
  "After execution, Foundfy will re-check this page and confirm whether the meta description changed.";

export const TITLE_VERIFICATION_PLAN =
  "After a later title execution, Foundfy will re-crawl this page and confirm the live title matches the approved value. If this page currently shares its title, Foundfy will also check that this page no longer uses the previous shared title. Changing this one page does not by itself resolve every duplicate-title page.";

export const EXTERNAL_VERIFICATION_PLAN =
  "After this change is live, run a new scan. Foundfy will re-check this page, confirm the live value matches the approved change, and check that the canonical and robots settings did not change.";

export const ADAPTER_NOT_CONNECTED = "adapter_not_connected" as const;

// ACT Step 1: approved changes published outside Foundfy. The provider records who
// published it; the reporting owner and time live on the same attempt row.
export const EXTERNAL_PUBLICATION_PROVIDERS = {
  owner: "owner_published",
  foundfy_manual: "foundfy_manual",
} as const;

// Fields that must not change when an external publication is verified. Title and
// meta description are content the owner may legitimately edit at the same time.
export const EXTERNAL_PUBLICATION_PRESERVE_FIELDS = ["canonical", "robots_meta"] as const;

export function externalPublicationIdempotencyKey(actionId: string): string {
  return `${actionId}:external-publication`;
}

export const OPEN_ACTION_STATUSES = ["prepared", "awaiting_approval", "approved"] as const;

export const EDITABLE_ACTION_STATUSES = ["prepared", "awaiting_approval"] as const;

export const CANCELLABLE_ACTION_STATUSES = [
  "prepared",
  "awaiting_approval",
  "approved",
] as const;
