import { describe, expect, it } from "vitest";
import {
  ACTION_CRAWL_HEADING,
  ACTION_EXECUTE_DISABLED,
  ACTION_EXECUTED_COPY,
  ACTION_INCONCLUSIVE_COPY,
  ACTION_LEARN_DECLINE_CAVEAT_COPY,
  ACTION_LEARN_HEADING,
  ACTION_LEARN_MIXED_COPY,
  ACTION_LEARN_NO_CHANGE_COPY,
  ACTION_LEARN_OTHER_FACTORS_COPY,
  ACTION_LEARN_WAITING_COPY,
  ACTION_NOT_VERIFIED_COPY,
  ACTION_PREPARE_LABEL,
  ACTION_STATUS_LABELS,
  ACTION_META_GROUP_COPY,
  ACTION_TITLE_GROUP_COPY,
  ACTION_UNSAFE_STALE_COPY,
  ACTION_VERIFICATION_STATE_HEADING,
  ACTION_VERIFIED_COPY,
  ACTION_VERIFY_FRESH_CRAWL_COPY,
  ACTION_VERIFY_LABEL,
  ACTION_PUBLISHED_BY_HEADING,
  ACTION_PUBLISHED_BY_LABELS,
  ACTION_REPORT_COPY,
  actionReportedOnCopy,
  actionReportConfirmCopy,
  externalVerificationCopy,
  learningObservedCopy,
} from "./display";
import { ACTION_VERIFICATION_PLAN, TITLE_VERIFICATION_PLAN } from "./config";
import {
  CANONICAL_REVIEW_DECIDE_COPY,
  CANONICAL_REVIEW_LABEL,
  CANONICAL_REVIEW_OUTCOME_LABELS,
  CANONICAL_REVIEW_WHY_COPY,
} from "./review-display";

const VERIFY_COPY = [
  ACTION_VERIFICATION_PLAN,
  ACTION_EXECUTED_COPY,
  ACTION_VERIFY_LABEL,
  ACTION_VERIFICATION_STATE_HEADING,
  ACTION_VERIFY_FRESH_CRAWL_COPY,
  ACTION_VERIFIED_COPY,
  ACTION_NOT_VERIFIED_COPY,
  ACTION_INCONCLUSIVE_COPY,
  ACTION_CRAWL_HEADING,
].join("\n");

describe("ACT display copy", () => {
  it("does not claim ranking or traffic improvement", () => {
    expect(ACTION_VERIFICATION_PLAN).toBe(
      "After execution, Foundfy will re-check this page and confirm whether the meta description changed.",
    );
    expect(ACTION_EXECUTE_DISABLED).toContain("site connection");
    expect(ACTION_UNSAFE_STALE_COPY).toContain("underlying evidence has changed");
    expect(ACTION_PREPARE_LABEL).toBe("Prepare this change");
    expect(ACTION_TITLE_GROUP_COPY).toContain("shares its title");
    expect(ACTION_TITLE_GROUP_COPY).not.toMatch(/fix all duplicate titles/i);
    expect(ACTION_META_GROUP_COPY).toBe(
      "This prepares a meta description for this page only. Other pages in the group may still need their own descriptions.",
    );
    expect(ACTION_META_GROUP_COPY).not.toMatch(/template|all pages|N pages|fix all/i);
    expect(TITLE_VERIFICATION_PLAN).not.toMatch(/fix all duplicate titles/i);
    expect(VERIFY_COPY).not.toMatch(/rank|traffic|clicks|impressions|SEO performance/i);
    expect(CANONICAL_REVIEW_LABEL).toBe("Review canonical");
    expect(CANONICAL_REVIEW_OUTCOME_LABELS.intentional).toBe("Looks intentional");
    expect(CANONICAL_REVIEW_OUTCOME_LABELS.needs_change).toBe("Needs changing");
    expect(CANONICAL_REVIEW_OUTCOME_LABELS.unsure).toBe("Not sure");
    expect(CANONICAL_REVIEW_WHY_COPY).toContain("preferred version");
    expect(CANONICAL_REVIEW_DECIDE_COPY).toContain("intentional");
    expect(CANONICAL_REVIEW_WHY_COPY).not.toMatch(/Prepare this change|Approve|Apply this change/);
  });

  it("keeps Executed status separate from verification copy", () => {
    expect(ACTION_STATUS_LABELS.executed).toBe("Executed");
    expect(ACTION_VERIFICATION_STATE_HEADING).toBe("Verification");
    expect(ACTION_VERIFY_LABEL).toBe("Check verification");
    expect(ACTION_VERIFY_FRESH_CRAWL_COPY).toBe(
      "Run a new scan to verify that this change is live.",
    );
    expect(ACTION_EXECUTED_COPY).toContain("Deployment and crawl verification are separate");
    expect(ACTION_VERIFIED_COPY).toContain("confirmed the meta description matches");
  });

  it("describes observed search change without causal claims", () => {
    expect(ACTION_LEARN_WAITING_COPY).toBe(
      "Foundfy will compare Google Search evidence after enough time has passed for Google's reporting to settle.",
    );
    const observed = learningObservedCopy({
      appearancesBefore: 120,
      appearancesAfter: 152,
      visitsBefore: 4,
      visitsAfter: 7,
    });
    const learnCopy = [
      ACTION_LEARN_HEADING,
      ACTION_LEARN_WAITING_COPY,
      ACTION_LEARN_OTHER_FACTORS_COPY,
      ACTION_LEARN_DECLINE_CAVEAT_COPY,
      ACTION_LEARN_MIXED_COPY,
      ACTION_LEARN_NO_CHANGE_COPY,
      observed,
    ].join("\n");

    expect(ACTION_LEARN_HEADING).toBe("After this change");
    expect(observed).toContain("32 more search appearances");
    expect(observed).toContain("3 more visits from Google");
    expect(learnCopy).not.toMatch(/caused|this meta description increased|improved rankings|traffic/i);
    expect(ACTION_LEARN_OTHER_FACTORS_COPY).toContain("Other factors may also have contributed");
  });
});

describe("ACT Step 1 external publication copy", () => {
  it("never attributes an owner publication to Foundfy", () => {
    expect(ACTION_STATUS_LABELS.published_externally).toBe("Published outside Foundfy");
    expect(ACTION_PUBLISHED_BY_HEADING).toBe("Reported by you");
    expect(ACTION_PUBLISHED_BY_LABELS.owner).toBe(
      "You or your team published it (as you reported; Foundfy did not publish this change)",
    );
    expect(ACTION_PUBLISHED_BY_LABELS.foundfy_manual).toBe(
      "Foundfy published it by hand for you (as you reported)",
    );
    expect(actionReportedOnCopy("2026-11-20T10:00:00.000Z")).toMatch(/^Reported on 11\/20\/2026/);
    expect(actionReportConfirmCopy("owner", "meta_description")).toMatch(/you or your team published/);
  });

  it("separates a publication report from verification", () => {
    expect(ACTION_REPORT_COPY).toMatch(/does not mark it as verified/);
    expect(
      externalVerificationCopy({ state: "inconclusive", field: "title", reason: null }),
    ).toMatch(/does not mean the change is missing/);
    expect(
      externalVerificationCopy({
        state: "not_verified",
        field: "meta_description",
        reason: "The canonical URL on this page changed after publication.",
      }),
    ).toBe("Not verified — The canonical URL on this page changed after publication.");
    expect(externalVerificationCopy({ state: "verified", field: "title", reason: null })).toMatch(
      /live page title matches the approved change/,
    );
  });
});
