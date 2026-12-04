import { getCaseServiceDeps, getMeta } from "@/server/services/case-service";
import { jsonResponse, respond } from "@/server/services/case-service/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return respond(() => jsonResponse(getMeta(getCaseServiceDeps())));
}
