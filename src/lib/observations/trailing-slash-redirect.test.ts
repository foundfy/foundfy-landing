import { describe, expect, it } from "vitest";
import { generateObservationDrafts } from "./engine";
import type { CrawlEvidenceContext } from "./types";
import { isRetiredTrailingSlashRedirectFinding, isTrailingSlashOnlyRedirect } from "./utils";

const BASE = "https://www.example.com";

function redirect(requestedUrl: string, finalUrl: string, hops: string[] = [requestedUrl]) {
  return {
    requestedUrl,
    finalUrl,
    redirectChain: hops.map((url) => ({ url, statusCode: 301 })),
  };
}

function page(id: string, input: ReturnType<typeof redirect>) {
  return {
    id,
    ...input,
    statusCode: 200,
    title: "Contacto | Example",
    metaDescription: "Contacta con nosotros.",
    canonical: input.finalUrl,
    robotsMeta: "index,follow",
    xRobotsTag: null,
    h1: ["Contacta con nosotros"],
    internalLinkCount: 3,
  };
}

function redirectFindings(pages: ReturnType<typeof page>[]) {
  const context: CrawlEvidenceContext = {
    crawlRunId: "run-1",
    websiteId: "site-1",
    hostname: "www.example.com",
    seedUrl: `${BASE}/`,
    pages,
    links: [],
    queue: [],
    artifacts: [],
  };
  return generateObservationDrafts(context).filter(
    (observation) => observation.ruleKey === "indexability.redirecting_url",
  );
}

describe("isTrailingSlashOnlyRedirect", () => {
  it.each([
    ["adds a trailing slash", redirect(`${BASE}/contacto`, `${BASE}/contacto/`)],
    ["removes a trailing slash", redirect(`${BASE}/contacto/`, `${BASE}/contacto`)],
    ["keeps the same query", redirect(`${BASE}/blog?p=2`, `${BASE}/blog/?p=2`)],
  ])("is true when the redirect only %s", (_label, input) => {
    expect(isTrailingSlashOnlyRedirect(input)).toBe(true);
  });

  it.each([
    ["changes the protocol", redirect("http://www.example.com/contacto", `${BASE}/contacto`)],
    ["changes the host", redirect("https://example.com/contacto", `${BASE}/contacto`)],
    ["changes the path", redirect(`${BASE}/contacto`, `${BASE}/contact/`)],
    ["changes the query", redirect(`${BASE}/blog`, `${BASE}/blog/?lang=es`)],
    ["adds a slash and changes the protocol", redirect("http://www.example.com/contacto", `${BASE}/contacto/`)],
    [
      "has an intermediate hop elsewhere",
      redirect(`${BASE}/contacto`, `${BASE}/contacto/`, [`${BASE}/contacto`, `${BASE}/es/contacto`]),
    ],
    ["has no redirect at all", { requestedUrl: `${BASE}/contacto/`, finalUrl: `${BASE}/contacto/`, redirectChain: [] }],
    ["has malformed evidence", { requestedUrl: `${BASE}/contacto`, finalUrl: 42, redirectChain: [] }],
    ["has a malformed hop", { requestedUrl: `${BASE}/a`, finalUrl: `${BASE}/a/`, redirectChain: [{ status: 301 }] }],
  ])("is false when the redirect %s", (_label, input) => {
    expect(isTrailingSlashOnlyRedirect(input)).toBe(false);
  });
});

describe("indexability.redirecting_url", () => {
  it("does not report a redirect that only adds a trailing slash", () => {
    expect(redirectFindings([page("p1", redirect(`${BASE}/contacto`, `${BASE}/contacto/`))])).toEqual([]);
  });

  it("still reports real redirects", () => {
    const findings = redirectFindings([
      page("p1", redirect("http://www.example.com/contacto", `${BASE}/contacto`)),
      page("p2", redirect("https://example.com/precios", `${BASE}/precios/`)),
      page("p3", redirect(`${BASE}/antigua`, `${BASE}/nueva/`)),
    ]);

    expect(findings.map((finding) => finding.pageId)).toEqual(["p1", "p2", "p3"]);
  });
});

describe("isRetiredTrailingSlashRedirectFinding", () => {
  it("recognizes a stored slash-only redirect finding", () => {
    expect(
      isRetiredTrailingSlashRedirectFinding({
        ruleKey: "indexability.redirecting_url",
        evidence: redirect(`${BASE}/contacto`, `${BASE}/contacto/`),
      }),
    ).toBe(true);
  });

  it("ignores real redirects and other rules with the same evidence", () => {
    expect(
      isRetiredTrailingSlashRedirectFinding({
        ruleKey: "indexability.redirecting_url",
        evidence: redirect("https://example.com/contacto", `${BASE}/contacto/`),
      }),
    ).toBe(false);
    expect(
      isRetiredTrailingSlashRedirectFinding({
        ruleKey: "indexability.non_200_page",
        evidence: redirect(`${BASE}/contacto`, `${BASE}/contacto/`),
      }),
    ).toBe(false);
    expect(isRetiredTrailingSlashRedirectFinding({ ruleKey: "indexability.redirecting_url", evidence: null })).toBe(
      false,
    );
  });
});
