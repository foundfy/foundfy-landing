import { readObserveSessionToken } from "@/lib/gsc/cookie";
import { observeJson } from "@/lib/gsc/http";
import { actionErrorResponse } from "@/lib/actions/http";
import { reportExternalPublication } from "@/lib/actions/lifecycle";
import { isValidUuid } from "@/lib/websites/uuid";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

type RouteContext = {
  params: Promise<{ websiteId: string; actionId: string }>;
};

// ACT Step 1: the owner reports that an approved change is already live on the site.
// Body: { "publishedBy": "owner" | "foundfy_manual" }. This records a report only;
// verification is a separate step against a later crawl.
export async function POST(request: Request, context: RouteContext) {
  const { websiteId, actionId } = await context.params;

  if (!isValidUuid(websiteId) || !isValidUuid(actionId)) {
    return observeJson({ error: "Invalid id." }, 400);
  }

  const body = (await request.json().catch(() => null)) as { publishedBy?: unknown } | null;

  try {
    const preview = await reportExternalPublication({
      websiteId,
      sessionToken: readObserveSessionToken(request),
      actionId,
      publishedBy: body?.publishedBy,
    });
    return observeJson(preview);
  } catch (error) {
    return actionErrorResponse(error, "Foundfy couldn't record this publication right now.");
  }
}
