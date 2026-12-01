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
  findActiveMissingMetaObservation: vi.fn(),
}));

// The real regression comparison runs; only its stored crawl data is faked.
vi.mock("@/lib/crawler/db/repository", () => ({
  getCrawlRunSummary: (...args: unknown[]) => getCrawlRunSummaryMock(...args),
  listPageMetadataForCrawlRun: (...args: unknown[]) => listPageMetadataForCrawlRunMock(...args),
}));

vi.mock("@/lib/observations/db/repository", () => ({
  listObservations: (...args: unknown[]) => listObservationsMock(...args),
}));

import { publicationViewFor } from "./external-publication";
import { verificationViewFor, verifyAction } from "./verify";

const WEBSITE_ID = "388c5109-fa75-4ba7-af55-f7c95a69122b";
const OTHER_WEBSITE_ID = "11111111-1111-4111-8111-111111111111";
const SESSION = "owner-session-token";
const URL = "https://www.example.com/es/guia";
const APPROVED = "Guía práctica para empezar con la pintura.";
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

function titleAction() {
  return publishedAction({
    actionType: "update_page_title" as const,
    field: "title" as const,
    observedBefore: "Example | Inicio",
    proposedValue: "Guía para empezar | Example",
    mutationSpec: {
      targetUrl: URL,
      field: "title" as const,
      before: "Example | Inicio",
      after: "Guía para empezar | Example",
    },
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

function pageRow(overrides: Record<string, unknown> = {}) {
  return {
    crawlRunId: "crawl-baseline",
    websiteId: WEBSITE_ID,
    requestedUrl: URL,
    finalUrl: URL,
    statusCode: 200,
    title: "Example | Inicio",
    metaDescription: null,
    canonical: null,
    robotsMeta: null,
    socialMetadata: null,
    ...overrides,
  };
}

const AFTER_CRAWL = {
  id: "crawl-after",
  websiteId: WEBSITE_ID,
  status: "completed",
  pagesCrawled: 10,
  completedAt: "2026-11-21T10:00:00.000Z",
};

function stageCrawls(input: { baseline?: Record<string, unknown>[]; after?: Record<string, unknown>[] }) {
  getCrawlRunSummaryMock.mockImplementation(async (id: string) =>
    id === "crawl-baseline"
      ? crawlSummary("crawl-baseline", "2026-11-18T10:00:00.000Z")
      : id === "crawl-after"
        ? crawlSummary("crawl-after", AFTER_CRAWL.completedAt)
        : null,
  );
  listPageMetadataForCrawlRunMock.mockImplementation(async (id: string) =>
    id === "crawl-baseline" ? (input.baseline ?? [pageRow()]) : (input.after ?? []),
  );
  listPagesForCrawlRunMock.mockResolvedValue(
    (input.after ?? []).map((row, index) => ({
      id: `page-after-${index}`,
      crawlRunId: "crawl-after",
      requestedUrl: row.requestedUrl,
      finalUrl: row.finalUrl,
      statusCode: row.statusCode,
      metaDescription: row.metaDescription ?? null,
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
  findActionAttemptByIdempotencyKeyMock.mockResolvedValue(reportAttempt());
  findLatestCompletedCrawlAfterMock.mockResolvedValue(AFTER_CRAWL);
  findLatestVerificationForActionMock.mockResolvedValue(null);
  findVerificationByIdempotencyMock.mockResolvedValue(null);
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

  it("verifies the exact approved meta description against the baseline crawl", async () => {
    stageCrawls({
      baseline: [
        pageRow({
          canonical: URL,
          robotsMeta: "index, follow",
          socialMetadata: { html_meta_description: null, og_description: "Antigua" },
        }),
      ],
      after: [
        pageRow({
          crawlRunId: "crawl-after",
          metaDescription: "Guía práctica para empezar con la pintura.",
          canonical: URL,
          robotsMeta: "index, follow",
          // Raw HTML value with extra whitespace; og:description did not follow the new
          // meta. Neither is a failure of the approved change.
          socialMetadata: {
            html_meta_description: `  Guía práctica para\n empezar con la pintura.  `,
            og_description: "Antigua",
          },
        }),
      ],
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
    });
    expect(JSON.stringify(row.evidenceSnapshot).length).toBeLessThan(8000);
    expect(findSuccessfulExecuteAttemptMock).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("verifies a page title change as a title verification", async () => {
    findActionByIdMock.mockResolvedValue(titleAction());
    stageCrawls({
      after: [pageRow({ crawlRunId: "crawl-after", title: "Guía para empezar | Example" })],
    });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "verified",
      verificationType: "update_page_title",
      observedValue: "Guía para empezar | Example",
    });
  });

  it("does not count other content edits on the page as regressions", async () => {
    stageCrawls({
      after: [
        pageRow({ crawlRunId: "crawl-after", metaDescription: APPROVED, title: "Nuevo título | Example" }),
      ],
    });

    await runVerify();

    expect(persisted().status).toBe("verified");
  });

  it("is not verified when the live value differs from the approved change", async () => {
    stageCrawls({ after: [pageRow({ crawlRunId: "crawl-after", metaDescription: "Otra descripción." })] });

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
    stageCrawls({ after: [pageRow({ crawlRunId: "crawl-after", metaDescription: null })] });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "not_verified",
      evidenceSnapshot: { reason: "The approved meta description is not on the live page." },
    });
  });

  it("is not verified when the canonical changed, even if the approved value is live", async () => {
    stageCrawls({
      baseline: [pageRow({ canonical: URL })],
      after: [
        pageRow({ crawlRunId: "crawl-after", metaDescription: APPROVED, canonical: "https://www.example.com/" }),
      ],
    });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "not_verified",
      evidenceSnapshot: {
        verdict: "fail",
        reason: "The canonical URL on this page changed after publication.",
      },
    });
  });

  it("is not verified when a noindex appeared after publication", async () => {
    stageCrawls({
      baseline: [pageRow({ robotsMeta: "index, follow" })],
      after: [pageRow({ crawlRunId: "crawl-after", metaDescription: APPROVED, robotsMeta: "noindex" })],
    });

    await runVerify();

    expect(persisted()).toMatchObject({
      status: "not_verified",
      evidenceSnapshot: { reason: "The robots meta tag on this page changed after publication." },
    });
  });

  it("is inconclusive (never absent) when the later crawl did not capture the page", async () => {
    stageCrawls({
      after: [pageRow({ crawlRunId: "crawl-after", requestedUrl: "https://www.example.com/", finalUrl: "https://www.example.com/" })],
    });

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
    stageCrawls({ after: [pageRow({ crawlRunId: "crawl-after", statusCode: 503, metaDescription: null })] });

    await runVerify();

    expect(persisted().status).toBe("inconclusive");
  });

  it("does not compare crawls that belong to another website", async () => {
    stageCrawls({ after: [pageRow({ crawlRunId: "crawl-after", metaDescription: APPROVED })] });
    getCrawlRunSummaryMock.mockImplementation(async (id: string) =>
      id === "crawl-baseline"
        ? crawlSummary("crawl-baseline", "2026-11-18T10:00:00.000Z", OTHER_WEBSITE_ID)
        : crawlSummary("crawl-after", AFTER_CRAWL.completedAt),
    );

    await runVerify();

    expect(persisted().status).toBe("inconclusive");
  });
});
