import { createCaseFromFormData, getCaseServiceDeps, listCases } from "@/server/services/case-service";
import { ApiException, jsonResponse, respond } from "@/server/services/case-service/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return respond(async () => {
    let fd: FormData;
    try {
      fd = await request.formData();
    } catch {
      throw new ApiException(400, "VALIDATION", "Oczekiwano formularza multipart/form-data");
    }
    const { caseId, created } = await createCaseFromFormData(getCaseServiceDeps(), fd);
    return jsonResponse({ caseId }, created ? 201 : 200);
  });
}

export async function GET(request: Request) {
  return respond(() => jsonResponse(listCases(getCaseServiceDeps(), new URL(request.url).searchParams)));
}
