import { afterEach, describe, expect, it, vi } from "vitest";

const reportExternalPublicationMock = vi.fn();

vi.mock("@/lib/actions/lifecycle", () => ({
  reportExternalPublication: (...args: unknown[]) => reportExternalPublicationMock(...args),
}));

import { ObserveAuthError } from "@/lib/gsc/types";
import { ActionError } from "@/lib/actions/types";
import { POST } from "./route";

const WEBSITE_ID = "388c5109-fa75-4ba7-af55-f7c95a69122b";
const ACTION_ID = "22222222-2222-4222-8222-222222222222";

function request(body: unknown, cookie = "foundfy_gsc_session=owner-token") {
  return new Request("https://www.foundfy.me/published", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function params(websiteId = WEBSITE_ID, actionId = ACTION_ID) {
  return { params: Promise.resolve({ websiteId, actionId }) };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/websites/[websiteId]/actions/[actionId]/published", () => {
  it("rejects invalid ids before any lookup", async () => {
    const response = await POST(request({ publishedBy: "owner" }), params("not-a-uuid"));

    expect(response.status).toBe(400);
    expect(reportExternalPublicationMock).not.toHaveBeenCalled();
  });

  it("passes the owner session, ids and publisher through", async () => {
    reportExternalPublicationMock.mockResolvedValue({
      id: ACTION_ID,
      status: "published_externally",
      publication: { publishedBy: "owner", reportedAt: "2026-11-20T10:00:00.000Z" },
    });

    const response = await POST(request({ publishedBy: "owner" }), params());

    expect(response.status).toBe(200);
    expect(reportExternalPublicationMock).toHaveBeenCalledWith({
      websiteId: WEBSITE_ID,
      sessionToken: "owner-token",
      actionId: ACTION_ID,
      publishedBy: "owner",
    });
    expect(await response.json()).toMatchObject({ status: "published_externally" });
    expect(response.headers.get("cache-control")).toMatch(/no-store/);
  });

  it("requires an owner session", async () => {
    reportExternalPublicationMock.mockRejectedValue(new ObserveAuthError(401, "Owner session required."));

    const response = await POST(request({ publishedBy: "owner" }, ""), params());

    expect(response.status).toBe(401);
  });

  it("returns a 400 for a missing or unknown publisher", async () => {
    reportExternalPublicationMock.mockRejectedValue(
      new ActionError("invalid_publisher", "Choose who published this change.", 400),
    );

    const response = await POST(request("not json"), params());
    const payload = await response.json();

    expect(response.status).toBe(400);
    expect(payload.reason).toBe("invalid_publisher");
    expect(reportExternalPublicationMock).toHaveBeenCalledWith(
      expect.objectContaining({ publishedBy: undefined }),
    );
  });

  it("returns a conflict when the change was already reported by someone else", async () => {
    reportExternalPublicationMock.mockRejectedValue(
      new ActionError("already_reported", "This change was already reported as published."),
    );

    const response = await POST(request({ publishedBy: "foundfy_manual" }), params());

    expect(response.status).toBe(409);
    expect((await response.json()).reason).toBe("already_reported");
  });
});
