/**
 * @vitest-environment jsdom
 *
 * ACT Step 1: what the owner sees for an approved change published outside Foundfy.
 * Fetch is mocked — this never writes production data.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionPreviewView } from "@/lib/actions/types";

vi.mock("./SitePageView.module.css", () => ({
  default: new Proxy(
    {},
    {
      get: (_target, property) => String(property),
    },
  ),
}));

import SiteActionPanel from "./SiteActionPanel";

const WEBSITE_ID = "a1dc5561-8cca-4e46-a336-691ce29e3075";
const URL = "https://www.example.com/es/guia";
const APPROVED = "Guía práctica para empezar con la pintura.";

function action(overrides: Partial<ActionPreviewView> = {}): ActionPreviewView {
  return {
    id: "action-1",
    status: "approved",
    actionType: "update_meta_description",
    field: "meta_description",
    targetPage: { id: "page-1", url: URL },
    currentValue: null,
    proposedValue: APPROVED,
    decision: {
      id: "decision-1",
      title: "Add a meta description",
      explanation: "",
      why: {
        searchDemand: null,
        websiteEvidence: "",
        goalContext: "",
        evidencePeriod: null,
        matchingConfidence: "",
        truncated: false,
      },
    },
    provenance: {
      decisionRunId: "run-1",
      crawlRunId: "crawl-1",
      gscSyncId: "sync-1",
      siteModelId: "model-1",
      goalId: "goal-1",
    },
    mutationSpec: { targetUrl: URL, field: "meta_description", before: null, after: APPROVED },
    verificationPlan: "",
    evidenceRefs: [],
    createdAt: "2026-11-19T09:00:00.000Z",
    approvedAt: "2026-11-19T10:00:00.000Z",
    executeAvailable: false,
    executeBlockedReason: "adapter_not_connected",
    reportPublicationAvailable: true,
    publication: null,
    verification: null,
    learning: null,
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

function render(view: ActionPreviewView, onActionChange = vi.fn()) {
  act(() => {
    root.render(
      createElement(SiteActionPanel, {
        websiteId: WEBSITE_ID,
        decision: view.decision,
        action: view,
        current: true,
        onActionChange,
      }),
    );
  });
  return onActionChange;
}

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!found) {
    throw new Error(`button not found: ${label}`);
  }
  return found as HTMLButtonElement;
}

describe("SiteActionPanel external publication", () => {
  it("asks who published the change and confirms before recording it", async () => {
    const published = action({
      status: "published_externally",
      reportPublicationAvailable: false,
      publication: { publishedBy: "owner", reportedAt: "2026-11-20T10:00:00.000Z" },
    });
    fetchMock.mockResolvedValue({ ok: true, json: async () => published });
    const onActionChange = render(action());

    expect(container.textContent).toContain("Already published?");
    expect(container.textContent).toContain("Reporting it does not mark it as verified.");

    act(() => button("I or my team published it").click());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain(
      "Confirm that you or your team published exactly the approved meta description on this page.",
    );

    await act(async () => button("Confirm").click());

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/websites/${WEBSITE_ID}/actions/action-1/published`,
      expect.objectContaining({ method: "POST", body: JSON.stringify({ publishedBy: "owner" }) }),
    );
    expect(onActionChange).toHaveBeenCalledWith(published);
  });

  it("does not offer the report when Foundfy can apply the change itself", () => {
    render(action({ reportPublicationAvailable: false, executeAvailable: true, executeBlockedReason: null }));

    expect(container.textContent).not.toContain("Already published?");
  });

  it("shows an owner publication as owner-published and not verified", () => {
    render(
      action({
        status: "published_externally",
        reportPublicationAvailable: false,
        publication: { publishedBy: "owner", reportedAt: "2026-11-20T10:00:00.000Z" },
        verification: {
          state: "not_verified",
          canCheck: false,
          expectedValue: APPROVED,
          observedValue: "Otra descripción.",
          verifiedAt: null,
          crawlRunId: "crawl-after",
          crawlCompletedAt: "2026-11-21T10:00:00.000Z",
          reason: "The canonical URL on this page changed after publication.",
        },
      }),
    );

    const text = container.textContent ?? "";
    expect(text).toContain("Published outside Foundfy");
    expect(text).toContain("Reported by you");
    expect(text).toContain(
      "You or your team published it (as you reported; Foundfy did not publish this change)",
    );
    expect(text).toMatch(/Reported on 11\/20\/2026/);
    expect(text).toContain("Not verified — The canonical URL on this page changed after publication.");
    expect(text).not.toContain("Foundfy created the approved change");
    expect(text).not.toMatch(/^Verified/m);
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });

  it("shows a manual Foundfy publication and a verified title with field-aware labels", () => {
    render(
      action({
        status: "published_externally",
        actionType: "update_page_title",
        field: "title",
        reportPublicationAvailable: false,
        publication: { publishedBy: "foundfy_manual", reportedAt: "2026-11-20T10:00:00.000Z" },
        verification: {
          state: "verified",
          canCheck: false,
          expectedValue: "Guía | Example",
          observedValue: "Guía | Example",
          verifiedAt: "2026-11-21T11:00:00.000Z",
          crawlRunId: "crawl-after",
          crawlCompletedAt: "2026-11-21T10:00:00.000Z",
          reason: null,
        },
      }),
    );

    const text = container.textContent ?? "";
    expect(text).toContain("Reported by you");
    expect(text).toContain("Foundfy published it by hand for you (as you reported)");
    // Owner-attested: never presented as an authenticated Foundfy execution.
    expect(text).not.toMatch(/Executed by Foundfy|Foundfy executed|Foundfy applied/);
    expect(text).toContain("live page title matches the approved change");
    expect(text).toContain("with no unapproved change to the canonical, robots or social image tags");
    expect(text).toContain("Expected title");
    expect(text).toContain("Observed title");
  });

  it("offers a verification check only once a later scan exists", () => {
    render(
      action({
        status: "published_externally",
        reportPublicationAvailable: false,
        publication: { publishedBy: "owner", reportedAt: "2026-11-20T10:00:00.000Z" },
        verification: {
          state: "fresh_crawl_required",
          canCheck: false,
          expectedValue: APPROVED,
          observedValue: null,
          verifiedAt: null,
          crawlRunId: null,
          crawlCompletedAt: null,
          reason: null,
        },
      }),
    );

    expect(container.textContent).toContain("Run a new scan to verify that this change is live.");
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });
});
