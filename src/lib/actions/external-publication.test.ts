import { beforeEach, describe, expect, it, vi } from "vitest";
import { ObserveAuthError } from "@/lib/gsc/types";

const requireObserveOwnerMock = vi.fn();
const findActionByIdMock = vi.fn();
const findActionAttemptByIdempotencyKeyMock = vi.fn();
const findSuccessfulExecuteAttemptMock = vi.fn();
const findLatestCompletedCrawlAfterMock = vi.fn();
const findLatestVerificationForActionMock = vi.fn();
const findVerificationByIdempotencyMock = vi.fn();
const insertActionVerificationMock = vi.fn();
const listPagesForCrawlRunMock = vi.fn();
const listVisibleActionsForWebsiteMock = vi.fn();
const findActiveMissingMetaObservationMock = vi.fn();
const getCrawlRunSummaryMock = vi.fn();
const listPageMetadataForCrawlRunMock = vi.fn();
const listObservationsMock = vi.fn();

vi.mock("@/lib/gsc/observe", () => ({
  requireObserveOwner: (...args: unknown[]) => requireObserveOwnerMock(...args),
}));

vi.mock("./db", () => ({
  findActionById: (...args: unknown[]) => findActionByIdMock(...args),
  findActionAttemptByIdempotencyKey: (...args: unknown[]) => findActionAttemptByIdempotencyKeyMock(...args),
  findSuccessfulExecuteAttempt: (...args: unknown[]) => findSuccessfulExecuteAttemptMock(...args),
  findLatestCompletedCrawlAfter: (...args: unknown[]) => findLatestCompletedCrawlAfterMock(...args),
  findLatestVerificationForAction: (...args: unknown[]) => findLatestVerificationForActionMock(...args),
  findVerificationByIdempotency: (...args: unknown[]) => findVerificationByIdempotencyMock(...args),
  insertActionVerification: (...args: unknown[]) => insertActionVerificationMock(...args),
  listPagesForCrawlRun: (...args: unknown[]) => listPagesForCrawlRunMock(...args),
  listVisibleActionsForWebsite: (...args: unknown[]) => listVisibleActionsForWebsiteMock(...args),
  findActiveMissingMetaObservation: (...args: unknown[]) => findActiveMissingMetaObservationMock(...args),
}));

// The real regression comparison runs; only its stored crawl data is faked.
vi.mock("@/lib/crawler/db/repository", () => ({
  getCrawlRunSummary: (...args: unknown[]) => getCrawlRunSummaryMock(...args),
  listPageMetadataForCrawlRun: (...args: unknown[]) => listPageMetadataForCrawlRunMock(...args),
}));

vi.mock("@/lib/observations/db/repository", () => ({
  listObservations: (...args: unknown[]) => listObservationsMock(...args),
}));

import { externalPublicationPreserveFields, publicationViewFor } from "./external-publication";
import { verificationViewFor, verifyAction } from "./verify";

const WEBSITE_ID = "388c5109-fa75-4ba7-af55-f7c95a69122b";
const OTHER_WEBSITE_ID = "11111111-1111-4111-8111-111111111111";
const SESSION = "owner-session-token";
const URL = "https://www.example.com/es/guia";
const OTHER_URL = "https://www.example.com/es/otra";
const APPROVED = "Guía práctica para empezar con la pintura.";
const OLD_TITLE = "Example | Inicio";
const APPROVED_TITLE = "Guía para empezar | Example";
const IMAGE = "https://www.example.com/og.jpg";
const REPORTED_AT = "2026-11-20T10:00:00.000Z";
const fetchSpy = vi.spyOn(globalThis, "fetch");

function publishedAction(overrides: Record<string, unknown> = {}) {
  return {
    id: "action-1",
    websiteId: WEBSITE_ID,
    decisionId: "decision-1",
    decisionRunId: "run-1",
    ownerId: "owner-1",
    actionType: "update_meta_description" as const,
    targetPageId: "page-before",
    targetPageUrl: URL,
    field: "meta_description" as const,
    observedBefore: null,
    proposedValue: APPROVED,
    mutationSpec: { targetUrl: URL, field: "meta_description" as const, before: null, after: APPROVED },
    pageContentHashAtPrepare: "hash-1",
    crawlRunId: "crawl-baseline",
    gscSyncId: "sync-1",
    siteModelId: "site-model-1",
    goalId: "goal-1",
    status: "published_externally" as const,
    approvedByOwnerId: "owner-1",
    approvedAt: "2026-11-19T10:00:00.000Z",
    createdAt: "2026-11-19T09:00:00.000Z",
    updatedAt: REPORTED_AT,
    evidenceRefs: [],
    ...overrides,
  };
}

function titleAction(overrides: Record<string, unknown> = {}) {
  return publishedAction({
    id: "action-title",
    actionType: "update_page_title" as const,
    field: "title" as const,
    observedBefore: OLD_TITLE,
    proposedValue: APPROVED_TITLE,
    mutationSpec: { targetUrl: URL, field: "title" as const, before: OLD_TITLE, after: APPROVED_TITLE },
    ...overrides,
  });
}

function reportAttempt(overrides: Record<string, unknown> = {}) {
  return {
    id: "attempt-external",
    actionId: "action-1",
    attemptNumber: 2,
    idempotencyKey: "action-1:external-publication",
    provider: "owner_published",
    result: "success" as const,
    errorCode: null,
    artifact: { publication: "external", reportedByOwnerId: "owner-1" },
    createdAt: REPORTED_AT,
    finishedAt: REPORTED_AT,
    ...overrides,
  };
}

function crawlSummary(id: string, completedAt: string, websiteId = WEBSITE_ID) {
  return {
    id,
    websiteId,
    status: "completed",
    hostname: "www.example.com",
    seedUrl: "https://www.example.com/",
    purpose: "site_sample",
    maxPages: 10,
    pagesCrawled: 10,
    pagesDiscovered: 12,
    errorMessage: null,
    startedAt: completedAt,
    completedAt,
  };
}

type PageInput = {
  crawlRunId?: string;
  requestedUrl?: string;
  statusCode?: number | null;
  title?: string | null;
  meta?: string | null;
  canonical?: string | null;
  robots?: string | null;
  // Overrides for stored social metadata; null = not collected (pre-social crawl).
  social?: Record<string, string | null> | null;
};

// A crawl row as persisted after social metadata collection: every stored key is
// present (null = absent on the page). The raw HTML meta lives in social metadata.
function pageRow(input: PageInput = {}) {
  const meta = input.meta === undefined ? null : input.meta;
  return {
    crawlRunId: input.crawlRunId ?? "crawl-baseline",
    websiteId: WEBSITE_ID,
    requestedUrl: input.requestedUrl ?? URL,
    finalUrl: input.requestedUrl ?? URL,
    statusCode: input.statusCode === undefined ? 200 : input.statusCode,
    title: input.title === undefined ? OLD_TITLE : input.title,
    metaDescription: meta,
    canonical: input.canonical === undefined ? URL : input.canonical,
    robotsMeta: input.robots === undefined ? "index, follow" : input.robots,
    socialMetadata:
      input.social === null
        ? null
        : {
            html_meta_description: meta,
            og_description: null,
            og_image: IMAGE,
            og_image_alt: "Pinceles",
            og_image_type: null,
            og_image_width: null,
            og_image_height: null,
            twitter_card: "summary_large_image",
            twitter_description: null,
            twitter_image: IMAGE,
            twitter_image_alt: "Pinceles",
            ...input.social,
          },
  };
}

const AFTER_CRAWL = {
  id: "crawl-after",
  websiteId: WEBSITE_ID,
  status: "completed",
  pagesCrawled: 10,
  completedAt: "2026-11-21T10:00:00.000Z",
};

function stageCrawls(input: { baseline?: PageInput; after?: PageInput | null }) {
  const baseline = [pageRow(input.baseline)];
  const after = input.after === null ? [] : [pageRow({ crawlRunId: "crawl-after", ...input.after })];
  getCrawlRunSummaryMock.mockImplementation(async (id: string) =>
    id === "crawl-baseline"
      ? crawlSummary("crawl-baseline", "2026-11-18T10:00:00.000Z")
      : id === "crawl-after"
        ? crawlSummary("crawl-after", AFTER_CRAWL.completedAt)
        : null,
  );
  listPageMetadataForCrawlRunMock.mockImplementation(async (id: string) =>
    id === "crawl-baseline" ? baseline : after,
  );
  listPagesForCrawlRunMock.mockResolvedValue(
    after.map((row, index) => ({
      id: `page-after-${index}`,
      crawlRunId: "crawl-after",
      requestedUrl: row.requestedUrl,
      finalUrl: row.finalUrl,
      statusCode: row.statusCode,
      metaDescription: row.metaDescription,
      contentHash: null,
    })),
  );
}

async function runVerify() {
  return verifyAction({ websiteId: WEBSITE_ID, sessionToken: SESSION, actionId: "action-1" });
}

function persisted() {
  return insertActionVerificationMock.mock.calls[0]?.[0] as Record<string, any>;
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchSpy.mockClear();
  requireObserveOwnerMock.mockResolvedValue({ owner: { id: "owner-1" } });
  findActionByIdMock.mockResolvedValue(publishedAction());
  findActionAttemptByIdempotencyKeyMock.mockImplementation(async (key: string) =>
    key === "action-1:external-publication" ? reportAttempt() : null,
  );
  findSuccessfulExecuteAttemptMock.mockResolvedValue(null);
  findLatestCompletedCrawlAfterMock.mockResolvedValue(AFTER_CRAWL);
  findLatestVerificationForActionMock.mockResolvedValue(null);
  findVerificationByIdempotencyMock.mockResolvedValue(null);
  listVisibleActionsForWebsiteMock.mockResolvedValue([]);
  listObservationsMock.mockResolvedValue([]);
  insertActionVerificationMock.mockImplementation(async (input: Record<string, unknown>) => ({
    id: "verification-1",
    ...input,
  }));
});

describe("publication view", () => {
  it("shows nothing before a change is reported as published", async () => {
    expect(await publicationViewFor(publishedAction({ status: "approved" }))).toBeNull();
    expect(findActionAttemptByIdempotencyKeyMock).not.toHaveBeenCalled();
  });

  it.each([
    ["owner_published", "owner"],
    ["foundfy_manual", "foundfy_manual"],
  ])("attributes a %s report to %s", async (provider, publishedBy) => {
    findActionAttemptByIdempotencyKeyMock.mockResolvedValue(reportAttempt({ provider }));

    expect(await publicationViewFor(publishedAction())).toEqual({
      publishedBy,
      reportedAt: REPORTED_AT,
    });
  });

  it.each([
    ["another action", { actionId: "action-2" }],
    ["a failed attempt", { result: "failure" }],
    ["a GitHub execution", { provider: "github", artifact: {} }],
  ])("does not treat %s as a publication report", async (_label, overrides) => {
    findActionAttemptByIdempotencyKeyMock.mockResolvedValue(reportAttempt(overrides));

    expect(await publicationViewFor(publishedAction())).toBeNull();
  });
});

describe("external publication verification view", () => {
  it("asks for a new scan until a crawl completes after the report", async () => {
    findLatestCompletedCrawlAfterMock.mockResolvedValue(null);

    const view = await verificationViewFor(publishedAction());

    expect(view).toMatchObject({ state: "fresh_crawl_required", canCheck: false, expectedValue: APPROVED });
    expect(findLatestCompletedCrawlAfterMock).toHaveBeenCalledWith({
      websiteId: WEBSITE_ID,
      afterIso: REPORTED_AT,
    });
  });

  it("offers a check once a later crawl exists, without claiming any result", async () => {
    const view = await verificationViewFor(publishedAction());

    expect(view).toMatchObject({ state: "ready", canCheck: true, observedValue: null, verifiedAt: null });
  });

  it("shows the latest stored result and its reason", async () => {
    findLatestVerificationForActionMock.mockResolvedValue({
      id: "verification-1",
      executionAttemptId: "attempt-external",
      crawlRunId: "crawl-after",
      status: "not_verified",
      expectedValue: APPROVED,
      observedValue: "Otra descripción.",
      verifiedAt: null,
      evidenceSnapshot: {
        crawlCompletedAt: AFTER_CRAWL.completedAt,
        reason: "The live meta description does not match the approved change.",
      },
    });

    const view = await verificationViewFor(publishedAction());

    expect(view).toMatchObject({
      state: "not_verified",
      canCheck: false,
      observedValue: "Otra descripción.",
      reason: "The live meta description does not match the approved change.",
    });
  });

  it("ignores a verification that belongs to a different attempt", async () => {
    findLatestVerificationForActionMock.mockResolvedValue({
      id: "verification-old",
      executionAttemptId: "attempt-github",
      crawlRunId: "crawl-after",
      status: "verified",
      expectedValue: APPROVED,
      observedValue: APPROVED,
      verifiedAt: "2026-11-21T11:00:00.000Z",
      evidenceSnapshot: {},
    });

    const view = await verificationViewFor(publishedAction());

    expect(view).toMatchObject({ state: "ready", canCheck: true, verifiedAt: null });
  });
});

describe("external publication regression contract", () => {
  it("preserves what the operator check preserves, minus the changed field", () => {
    expect(externalPublicationPreserveFields("meta_description")).toEqual([
      "title",
      "canonical",
      "robots_meta",
      "og_image",
      "og_image_alt",
      "twitter_image",
      "twitter_image_alt",
      "twitter_card",
    ]);
    expect(externalPublicationPreserveFields("title")).toEqual([
      "canonical",
      "robots_meta",
      "og_image",
      "og_image_alt",
      "twitter_image",
      "twitter_image_alt",
      "twitter_card",
    ]);
  });
});

describe("verifyAction for external publications", () => {
  it("denies a non-owner", async () => {
    requireObserveOwnerMock.mockRejectedValue(new ObserveAuthError(401, "Owner session required."));

    await expect(runVerify()).rejects.toBeInstanceOf(ObserveAuthError);
    expect(insertActionVerificationMock).not.toHaveBeenCalled();
  });

  it("does not verify without a publication report", async () => {
    findActionAttemptByIdempotencyKeyMock.mockResolvedValue(null);

    await expect(runVerify()).rejects.toMatchObject({ code: "not_executed" });
    expect(insertActionVerificationMock).not.toHaveBeenCalled();
  });

  it("requires a crawl completed after the report and writes nothing without one", async () => {
    findLatestCompletedCrawlAfterMock.mockResolvedValue(null);

    await expect(runVerify()).rejects.toMatchObject({ code: "fresh_crawl_required" });
    expect(findLatestCompletedCrawlAfterMock).toHaveBeenCalledWith({
      websiteId: WEBSITE_ID,
      afterIso: REPORTED_AT,
    });
    expect(insertActionVerificationMock).not.toHaveBeenCalled();
  });

  it("returns the stored result for the same report and crawl", async () => {
    findVerificationByIdempotencyMock.mockResolvedValue({ id: "verification-1", status: "verified" });

    const result = await runVerify();

    expect(result).toEqual({ id: "verification-1", status: "verified" });
    expect(getCrawlRunSummaryMock).not.toHaveBeenCalled();
    expect(insertActionVerificationMock).not.toHaveBeenCalled();
  });

  it("verifies the exact approved meta description with every protected field unchanged", async () => {
    stageCrawls({
      baseline: { social: { og_description: "Antigua" } },
      after: {
        meta: "Guía práctica para empezar con la pintura.",
        // Raw HTML value with extra whitespace; og:description did not follow the
        // new meta. Neither is a failure of the approved change (documented).
        social: {
          html_meta_description: `  Guía práctica para\n empezar con la pintura.  `,
          og_description: "Antigua",
        },
      },
    });

    await runVerify();

    expect(getCrawlRunSummaryMock).toHaveBeenCalledWith("crawl-baseline");
    expect(getCrawlRunSummaryMock).toHaveBeenCalledWith("crawl-after");
    const row = persisted();
    expect(row).toMatchObject({
      actionId: "action-1",
      websiteId: WEBSITE_ID,
      executionAttemptId: "attempt-external",
      crawlRunId: "crawl-after",
      targetPageId: "page-after-0",
      status: "verified",
      expectedValue: APPROVED,
      verificationType: "update_meta_description",
    });
    expect(row.evidenceSnapshot).toMatchObject({
      kind: "external_publication",
      verdict: "pass",
      baselineCrawlId: "crawl-baseline",
      crawlRunId: "crawl-after",
      reason: null,
      concurrentApprovedChanges: [],
    });
    const checkedFields = row.evidenceSnapshot.checks.map((check: { field: string }) => check.field);
    expect(checkedFields).toEqual(
      expect.arrayContaining([
        "meta_description",
        "title",
        "canonical",
        "robots_meta",
        "og_image",
        "og_image_alt",
        "twitter_image",
        "twitter_image_alt",
        "twitter_card",
      ]),
    );
    expect(JSON.stringify(row.evidenceSnapshot).length).toBeLessThan(8000);
    expect(findSuccessfulExecuteAttemptMock).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("verifies a page title change as a title verification", async () => {
    findActionByIdMock.mockResolvedValue(titleAction());
    findActionAttemptByIdempotencyKeyMock.mockResolvedValue(
      reportAttempt({ actionId: "action-title", idempotencyKey: "action-title:external-publication" }),
    );
    stageCrawls({ after: { title: APPROVED_TITLE } });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "verified",
      verificationType: "update_page_title",
      observedValue: APPROVED_TITLE,
    });
  });

  it("is not verified when the live value differs from the approved change", async () => {
    stageCrawls({ after: { meta: "Otra descripción." } });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "not_verified",
      observedValue: "Otra descripción.",
      evidenceSnapshot: {
        verdict: "fail",
        reason: "The live meta description does not match the approved change.",
      },
    });
  });

  it("is not verified when the approved value is missing from the live page", async () => {
    stageCrawls({ after: { meta: null } });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "not_verified",
      evidenceSnapshot: { reason: "The approved meta description is not on the live page." },
    });
  });

  it("treats an unapproved title change as a regression", async () => {
    stageCrawls({ after: { meta: APPROVED, title: "Nuevo título | Example" } });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "not_verified",
      evidenceSnapshot: { verdict: "fail", reason: "The page title on this page changed after publication." },
    });
  });

  it("treats a removed title as a regression", async () => {
    stageCrawls({ after: { meta: APPROVED, title: null } });

    await runVerify();

    expect(persisted().status).toBe("not_verified");
  });

  it.each([
    ["canonical", { canonical: "https://www.example.com/" }, "The canonical URL on this page changed after publication."],
    ["robots", { robots: "noindex" }, "The robots meta tag on this page changed after publication."],
    ["og:image", { social: { og_image: null } }, "The Open Graph image on this page changed after publication."],
    ["og:image:alt", { social: { og_image_alt: "Otra" } }, "The Open Graph image alt text on this page changed after publication."],
    ["twitter:image", { social: { twitter_image: "https://www.example.com/otra.jpg" } }, "The Twitter image on this page changed after publication."],
    ["twitter:image:alt", { social: { twitter_image_alt: null } }, "The Twitter image alt text on this page changed after publication."],
    ["twitter:card", { social: { twitter_card: "summary" } }, "The Twitter card on this page changed after publication."],
  ])("treats a %s regression as not verified even with the approved value live", async (_label, change, reason) => {
    const after = { meta: APPROVED, ...change } as PageInput;
    if (after.social) {
      after.social = { html_meta_description: APPROVED, ...after.social };
    }
    stageCrawls({ after });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "not_verified",
      evidenceSnapshot: { verdict: "fail", reason },
    });
  });

  it("is inconclusive, never verified, when the baseline lacks social metadata", async () => {
    stageCrawls({ baseline: { social: null }, after: { meta: APPROVED } });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "inconclusive",
      evidenceSnapshot: {
        verdict: "not_verified",
        reason:
          "One of the compared scans did not record every page detail Foundfy checks (such as social image tags), so it cannot confirm the change yet.",
      },
    });
  });

  it("is inconclusive when the later crawl lacks social metadata", async () => {
    stageCrawls({ after: { meta: APPROVED, social: null } });

    await runVerify();

    expect(persisted().status).toBe("inconclusive");
  });

  it("is inconclusive (never absent) when the later crawl did not capture the page", async () => {
    stageCrawls({ after: { requestedUrl: "https://www.example.com/" } });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "inconclusive",
      targetPageId: null,
      observedValue: null,
      evidenceSnapshot: {
        verdict: "not_verified",
        reason: "Foundfy did not capture this page in both scans, so it cannot confirm the change yet.",
      },
    });
  });

  it("is inconclusive when the page could not be fetched in the later crawl", async () => {
    stageCrawls({ after: { statusCode: 503, meta: null } });

    await runVerify();

    expect(persisted().status).toBe("inconclusive");
  });

  it("does not compare crawls that belong to another website", async () => {
    stageCrawls({ after: { meta: APPROVED } });
    getCrawlRunSummaryMock.mockImplementation(async (id: string) =>
      id === "crawl-baseline"
        ? crawlSummary("crawl-baseline", "2026-11-18T10:00:00.000Z", OTHER_WEBSITE_ID)
        : crawlSummary("crawl-after", AFTER_CRAWL.completedAt),
    );

    await runVerify();

    expect(persisted().status).toBe("inconclusive");
  });
});

describe("several approved changes on the same page", () => {
  function reportedTitleAction(overrides: Record<string, unknown> = {}) {
    return titleAction({ status: "published_externally", ...overrides });
  }

  function attemptsFor(map: Record<string, unknown>) {
    findActionAttemptByIdempotencyKeyMock.mockImplementation(async (key: string) => map[key] ?? null);
  }

  const META_REPORT = { "action-1:external-publication": reportAttempt() };
  const TITLE_REPORT = {
    "action-title:external-publication": reportAttempt({
      id: "attempt-title",
      actionId: "action-title",
      idempotencyKey: "action-title:external-publication",
    }),
  };

  it("accepts a title that equals a separately approved and reported title", async () => {
    listVisibleActionsForWebsiteMock.mockResolvedValue([publishedAction(), reportedTitleAction()]);
    attemptsFor({ ...META_REPORT, ...TITLE_REPORT });
    stageCrawls({ after: { meta: APPROVED, title: APPROVED_TITLE } });

    await runVerify();

    expect(listVisibleActionsForWebsiteMock).toHaveBeenCalledWith(WEBSITE_ID);
    expect(persisted()).toMatchObject({
      status: "verified",
      evidenceSnapshot: {
        concurrentApprovedChanges: [{ actionId: "action-title", field: "title" }],
      },
    });
    // Only this action is verified; the title action keeps its own verification.
    expect(insertActionVerificationMock).toHaveBeenCalledTimes(1);
    expect(persisted().actionId).toBe("action-1");
  });

  it("still fails when the title differs from the separately approved title", async () => {
    listVisibleActionsForWebsiteMock.mockResolvedValue([publishedAction(), reportedTitleAction()]);
    attemptsFor({ ...META_REPORT, ...TITLE_REPORT });
    stageCrawls({ after: { meta: APPROVED, title: "Otro título | Example" } });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "not_verified",
      evidenceSnapshot: { reason: "The page title on this page changed after publication." },
    });
  });

  it("does not accept a title from an approved change without publication evidence", async () => {
    listVisibleActionsForWebsiteMock.mockResolvedValue([
      publishedAction(),
      titleAction({ status: "approved" }),
    ]);
    attemptsFor({ ...META_REPORT });
    stageCrawls({ after: { meta: APPROVED, title: APPROVED_TITLE } });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "not_verified",
      evidenceSnapshot: { concurrentApprovedChanges: [] },
    });
  });

  it("does not accept a title reported as published when its report record is missing", async () => {
    listVisibleActionsForWebsiteMock.mockResolvedValue([publishedAction(), reportedTitleAction()]);
    attemptsFor({ ...META_REPORT });
    stageCrawls({ after: { meta: APPROVED, title: APPROVED_TITLE } });

    await runVerify();

    expect(persisted().status).toBe("not_verified");
  });

  it("does not accept an approved title from another page", async () => {
    listVisibleActionsForWebsiteMock.mockResolvedValue([
      publishedAction(),
      reportedTitleAction({
        targetPageUrl: OTHER_URL,
        mutationSpec: { targetUrl: OTHER_URL, field: "title", before: OLD_TITLE, after: APPROVED_TITLE },
      }),
    ]);
    attemptsFor({ ...META_REPORT, ...TITLE_REPORT });
    stageCrawls({ after: { meta: APPROVED, title: APPROVED_TITLE } });

    await runVerify();

    expect(persisted().status).toBe("not_verified");
  });

  it("accepts a title applied by a successful adapter execution", async () => {
    listVisibleActionsForWebsiteMock.mockResolvedValue([
      publishedAction(),
      titleAction({ status: "executed" }),
    ]);
    attemptsFor({ ...META_REPORT });
    findSuccessfulExecuteAttemptMock.mockResolvedValue({
      id: "attempt-github",
      actionId: "action-title",
      provider: "github",
      result: "success",
    });
    stageCrawls({ after: { meta: APPROVED, title: APPROVED_TITLE } });

    await runVerify();

    expect(findSuccessfulExecuteAttemptMock).toHaveBeenCalledWith("action-title");
    expect(persisted().status).toBe("verified");
  });

  it("never lets another approved change hide a canonical regression", async () => {
    listVisibleActionsForWebsiteMock.mockResolvedValue([publishedAction(), reportedTitleAction()]);
    attemptsFor({ ...META_REPORT, ...TITLE_REPORT });
    stageCrawls({ after: { meta: APPROVED, title: APPROVED_TITLE, canonical: "https://www.example.com/" } });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "not_verified",
      evidenceSnapshot: { reason: "The canonical URL on this page changed after publication." },
    });
  });
});

describe("existing GitHub ACT verification", () => {
  it("keeps the executed path separate from external publication checks", async () => {
    findActionByIdMock.mockResolvedValue(publishedAction({ status: "executed" }));
    findSuccessfulExecuteAttemptMock.mockResolvedValue({
      id: "attempt-github",
      actionId: "action-1",
      provider: "github",
      result: "success",
      createdAt: REPORTED_AT,
      finishedAt: REPORTED_AT,
    });
    listPagesForCrawlRunMock.mockResolvedValue([
      {
        id: "page-after",
        crawlRunId: "crawl-after",
        requestedUrl: URL,
        finalUrl: URL,
        statusCode: 200,
        metaDescription: APPROVED,
        contentHash: null,
      },
    ]);
    findActiveMissingMetaObservationMock.mockResolvedValue(null);

    await runVerify();

    expect(findSuccessfulExecuteAttemptMock).toHaveBeenCalledWith("action-1");
    expect(listVisibleActionsForWebsiteMock).not.toHaveBeenCalled();
    expect(getCrawlRunSummaryMock).not.toHaveBeenCalled();
    expect(persisted()).toMatchObject({ status: "verified", executionAttemptId: "attempt-github" });
    expect(persisted().verificationType).toBeUndefined();
  });
});
