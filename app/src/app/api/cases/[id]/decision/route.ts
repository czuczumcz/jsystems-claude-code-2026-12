import { getCaseServiceDeps } from "@/server/services/case-service";
import { saveDecision } from "@/server/services/case-service/decision";
import { ApiException, jsonResponse, respond } from "@/server/services/case-service/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const { id } = await params;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiException(400, "VALIDATION", "Nieprawidłowy format żądania (oczekiwano JSON)");
    }
    return jsonResponse(saveDecision(getCaseServiceDeps(), id, body));
  });
}
