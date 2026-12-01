export const REGRESSION_SAFETY_FIELDS = [
  "title",
  "meta_description",
  "canonical",
  "robots_meta",
  "og_description",
  "og_image",
  "og_image_alt",
  "twitter_description",
  "twitter_image",
  "twitter_image_alt",
  "twitter_card",
] as const;

export type RegressionSafetyField = (typeof REGRESSION_SAFETY_FIELDS)[number];

export type FieldPresence = "present" | "absent" | "unknown";

export type ObservedField = {
  presence: FieldPresence;
  value: string | null;
};

export type PageMetadataEvidence = {
  requestedUrl: string;
  finalUrl: string;
  statusCode: number | null;
  fields: Record<RegressionSafetyField, ObservedField>;
};

export type CrawlMetadataSnapshot = {
  websiteId: string;
  crawlRunId: string;
  status: string;
  pagesCrawled: number;
  completedAt: string | null;
  pages: PageMetadataEvidence[];
  findings?: Array<{
    ruleKey: string;
    pageUrl?: string | null;
  }>;
};

export type ExpectedFieldChange = {
  url: string;
  field: RegressionSafetyField;
  after: string;
};

// Optional comparison policy. Defaults keep the operator regression check unchanged.
export type RegressionComparisonOptions = {
  // When a meta description is expected to change, also require og/twitter
  // descriptions (when present) to follow it. Default: true.
  checkRelatedDescriptions?: boolean;
  // Compare expected values after collapsing whitespace (HTML renders runs of
  // whitespace as one space). Default: false (exact match after trim).
  collapseWhitespace?: boolean;
  // Values that were separately approved AND published for other fields of the
  // same URLs. A preserve field whose live value equals one of these is not a
  // regression; any other change to that field still is. Default: none.
  approvedConcurrentChanges?: ExpectedFieldChange[];
};

export type ManualSeoImprovementSpec = RegressionComparisonOptions & {
  websiteId: string;
  urls: string[];
  baseline: CrawlMetadataSnapshot;
  verification: CrawlMetadataSnapshot;
  expectedChanges: ExpectedFieldChange[];
  preserveFields?: RegressionSafetyField[];
  originalFindingRuleKey?: string;
};

export type PersistedRegressionCheckInput = RegressionComparisonOptions & {
  websiteId: string;
  baselineCrawlId: string;
  verificationCrawlId: string;
  urls: string[];
  expectedChanges: ExpectedFieldChange[];
  preserveFields?: RegressionSafetyField[];
  originalFindingRuleKey?: string;
};

export type FieldCheckOutcome = "unchanged" | "changed" | "removed" | "missing" | "unknown";

export type FieldCheck = {
  url: string;
  field: RegressionSafetyField;
  role: "expected_change" | "related" | "preserve";
  outcome: FieldCheckOutcome;
  before: ObservedField;
  after: ObservedField;
  result: "pass" | "fail" | "not_verified";
  note: string;
};

export type UrlMatch = {
  url: string;
  matched: boolean;
};

export type OriginalIssueStatus = "resolved" | "still_present" | "not_verified";

export type RegressionSafetyVerdict = "pass" | "fail" | "not_verified";

export type RegressionSafetyReport = {
  verdict: RegressionSafetyVerdict;
  websiteId: string;
  urls: UrlMatch[];
  baselineCrawlId: string;
  baselineCompletedAt: string | null;
  verificationCrawlId: string;
  verificationCompletedAt: string | null;
  originalIssueStatus: OriginalIssueStatus | null;
  checks: FieldCheck[];
  limitations: string[];
  summary: string;
};
