import { normalizeCrawlUrl, normalizeSiteHostname } from "@/lib/crawler/url/normalize";

export function normalizeComparableUrl(url: string, baseUrl?: string): string | null {
  return normalizeCrawlUrl(url, baseUrl);
}

function withoutTrailingSlash(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`;
  } catch {
    return null;
  }
}

/**
 * True when every hop of a redirect only adds or removes a trailing slash on the
 * same URL (same protocol, host, path and query). Foundfy normalizes trailing
 * slashes when it discovers URLs, so it cannot tell whether the site itself links
 * to the other form: such a redirect is not reported as a finding. Protocol, host,
 * path or query changes are still real redirects.
 */
export function isTrailingSlashOnlyRedirect(input: {
  requestedUrl: unknown;
  finalUrl: unknown;
  redirectChain?: unknown;
}): boolean {
  if (typeof input.requestedUrl !== "string" || typeof input.finalUrl !== "string") {
    return false;
  }
  const hops = Array.isArray(input.redirectChain) ? input.redirectChain : [];
  const urls = [
    input.requestedUrl,
    ...hops.map((hop) => (hop && typeof hop === "object" ? (hop as { url?: unknown }).url : null)),
    input.finalUrl,
  ];
  if (urls.some((url) => typeof url !== "string")) {
    return false;
  }
  if (input.requestedUrl === input.finalUrl && hops.length === 0) {
    return false;
  }

  const keys = urls.map((url) => withoutTrailingSlash(url as string));
  return keys.every((key) => key !== null && key === keys[0]);
}

/**
 * A stored `indexability.redirecting_url` finding that only reflects a trailing-slash
 * redirect. Crawls before this rule change recorded these; they disappear afterwards
 * without any change on the site, so they must not be reported as fixed or used to
 * prioritize rescans.
 */
export function isRetiredTrailingSlashRedirectFinding(observation: {
  ruleKey: string;
  evidence?: Record<string, unknown> | null;
}): boolean {
  return (
    observation.ruleKey === "indexability.redirecting_url" &&
    isTrailingSlashOnlyRedirect({
      requestedUrl: observation.evidence?.requestedUrl,
      finalUrl: observation.evidence?.finalUrl,
      redirectChain: observation.evidence?.redirectChain,
    })
  );
}

export function urlsMatch(left: string, right: string, baseUrl?: string): boolean {
  const normalizedLeft = normalizeComparableUrl(left, baseUrl);
  const normalizedRight = normalizeComparableUrl(right, baseUrl);

  if (!normalizedLeft || !normalizedRight) {
    return false;
  }

  return normalizedLeft === normalizedRight;
}

export function hasNoindex(robotsMeta: string | null, xRobotsTag: string | null): boolean {
  const combined = `${robotsMeta ?? ""} ${xRobotsTag ?? ""}`.toLowerCase();
  return combined.includes("noindex");
}

export function isIndexablePage(page: {
  statusCode: number | null;
  robotsMeta: string | null;
  xRobotsTag: string | null;
}): boolean {
  if (page.statusCode !== 200) {
    return false;
  }

  return !hasNoindex(page.robotsMeta, page.xRobotsTag);
}

export function groupByNormalizedValue<T>(
  items: T[],
  getValue: (item: T) => string | null | undefined,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();

  for (const item of items) {
    const raw = getValue(item)?.trim();
    if (!raw) {
      continue;
    }

    const key = raw.toLowerCase();
    const existing = groups.get(key) ?? [];
    existing.push(item);
    groups.set(key, existing);
  }

  return groups;
}

export function buildPageSubjectKey(pageId: string): string {
  return `page:${pageId}`;
}

export function buildQueueSubjectKey(queueId: string): string {
  return `queue:${queueId}`;
}

export function buildLinkSubjectKey(linkId: string): string {
  return `link:${linkId}`;
}

export function buildSiteSubjectKey(suffix: string): string {
  return `site:${suffix}`;
}

export function buildUrlSubjectKey(url: string, baseUrl?: string): string {
  const normalized = normalizeComparableUrl(url, baseUrl);
  return `url:${normalized ?? url}`;
}

export function sameSiteHostname(url: string, siteHostname: string): boolean {
  try {
    const parsed = new URL(url);
    return normalizeSiteHostname(parsed.hostname) === normalizeSiteHostname(siteHostname);
  } catch {
    return false;
  }
}

export function extractSitemapUrls(artifacts: Array<{ parsed: Record<string, unknown> | null }>): string[] {
  const urls = new Set<string>();

  for (const artifact of artifacts) {
    const parsedUrls = artifact.parsed?.urls;
    if (!Array.isArray(parsedUrls)) {
      continue;
    }

    for (const entry of parsedUrls) {
      if (typeof entry === "string" && entry.trim()) {
        urls.add(entry.trim());
      }
    }
  }

  return [...urls];
}
