import { getCaseServiceDeps, getOrderWithHistory, parseOrderId } from "@/server/services/case-service";
import { jsonResponse, respond } from "@/server/services/case-service/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  return respond(async () => {
    const { orderId } = await params;
    return jsonResponse(getOrderWithHistory(getCaseServiceDeps(), parseOrderId(orderId)));
  });
}
