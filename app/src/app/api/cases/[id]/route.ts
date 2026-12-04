import { getCaseServiceDeps, getCaseViewOrThrow } from "@/server/services/case-service";
import { jsonResponse, respond } from "@/server/services/case-service/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const { id } = await params;
    return jsonResponse(getCaseViewOrThrow(getCaseServiceDeps(), id));
  });
}
