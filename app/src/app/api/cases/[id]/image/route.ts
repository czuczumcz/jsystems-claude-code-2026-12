import { getCaseImageBytes, getCaseServiceDeps } from "@/server/services/case-service";
import { respond } from "@/server/services/case-service/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const { id } = await params;
    const bytes = await getCaseImageBytes(getCaseServiceDeps(), id);
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: { "Content-Type": "image/jpeg", "Content-Length": String(bytes.length), "Cache-Control": "private, max-age=300" },
    });
  });
}
