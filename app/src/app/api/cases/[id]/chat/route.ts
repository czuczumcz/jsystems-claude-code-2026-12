import { createUIMessageStreamResponse, safeValidateUIMessages } from "ai";
import { z } from "zod";
import { createChatStream, validateChatMessages } from "@/server/ai/chat";
import { createAnalysisStream } from "@/server/ai/stream";
import { getKnowledgeBase } from "@/server/kb";
import { getCaseServiceDeps } from "@/server/services/case-service";
import { ApiException, respond } from "@/server/services/case-service/http";
import { claimRun, executePipeline, getPipelineDeps } from "@/server/services/pipeline-service";
import { dataPartSchemas, type CaseView } from "@/shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Image 2 x 20 s + Jev (3 x 10 s plus backoff) + agent 2 x 30 s, with headroom (ADR-002 §3.1). Ignored by `next start`.
export const maxDuration = 180;

const BodySchema = z.object({
  trigger: z.enum(["analyze", "retry", "message"]),
  messages: z.array(z.unknown()).optional(),
});

const MAX_MESSAGE_CHARS = 4000;
const CASE_LOCKED_MESSAGE = "Sprawa jest zamknięta — decyzja końcowa została już zapisana.";
const FINISHED: ReadonlyArray<CaseView["analysisStatus"]> = ["done", "done_with_failures"];

/** Follow-up turn (ADR-001 §3.7): guards first (404, lock, analysis state, message shape), then the stream. */
async function handleMessage(id: string, raw: unknown[] | undefined): Promise<Response> {
  const caseDeps = getCaseServiceDeps();
  const view = /^[A-Za-z0-9_-]+$/.test(id) ? caseDeps.cases.getCaseView(id) : null;
  if (!view) throw new ApiException(404, "CASE_NOT_FOUND", "Nie znaleziono sprawy");
  if (view.finalDecision) throw new ApiException(409, "CASE_LOCKED", CASE_LOCKED_MESSAGE);
  if (!FINISHED.includes(view.analysisStatus)) {
    throw new ApiException(409, "ANALYSIS_NOT_FINISHED", "Analiza tej sprawy jeszcze się nie zakończyła. Rozmowa będzie dostępna po analizie.");
  }
  // The client sends only its new message (D-001-5); anything earlier in the array is ignored, never trusted.
  const incoming = raw?.at(-1);
  const invalid = () => new ApiException(400, "VALIDATION", "Nieprawidłowa wiadomość w żądaniu");
  if (incoming === undefined) throw invalid();
  const checked = await safeValidateUIMessages({ messages: [incoming], dataSchemas: dataPartSchemas });
  if (!checked.success) throw invalid();
  const message = checked.data[0]!;
  const texts = message.parts.filter((p) => p.type === "text");
  const length = texts.reduce((n, p) => n + (p as { text: string }).text.length, 0);
  const history = view.messages;
  if (
    message.role !== "user" ||
    texts.length !== message.parts.length ||
    length === 0 ||
    length > MAX_MESSAGE_CHARS ||
    history.some((m) => m.id === message.id)
  ) {
    throw invalid();
  }
  const deps = { ...getPipelineDeps(caseDeps), kb: getKnowledgeBase() };
  const messages = [...history, message];
  if (!(await validateChatMessages(id, view, deps, messages))) {
    throw new ApiException(500, "HISTORY_INVALID", "Nie udało się odczytać historii rozmowy.");
  }
  const stream = createChatStream({ caseId: id, messages: messages as never, deps });
  return createUIMessageStreamResponse({ stream, headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/cases/{id}/chat (ADR-001 §3.6, §3.7).
 * `analyze` / `retry`: start the pipeline and stream the first assistant message (T15).
 * `message`: follow-up chat turn (T16).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => {
    const { id } = await params;
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      throw new ApiException(400, "VALIDATION", "Nieprawidłowy format żądania (oczekiwano JSON)");
    }
    const body = BodySchema.safeParse(raw);
    if (!body.success) throw new ApiException(400, "VALIDATION", "Nieprawidłowe żądanie: oczekiwano pola trigger (analyze, retry lub message)");

    if (body.data.trigger === "message") return handleMessage(id, body.data.messages);

    // The analysis trigger carries no user message. A client that sends `messages` anyway (the documented fallback)
    // must still send well-formed ones; they are neither stored nor given to a model.
    if (body.data.messages && body.data.messages.length > 0) {
      const checked = await safeValidateUIMessages({ messages: body.data.messages, dataSchemas: dataPartSchemas });
      if (!checked.success) throw new ApiException(400, "VALIDATION", "Nieprawidłowe wiadomości w żądaniu");
    }

    const trigger = body.data.trigger;
    const caseDeps = getCaseServiceDeps();
    const deps = getPipelineDeps(caseDeps); // before the claim: a failure here must not leave the case `running`
    claimRun(caseDeps.cases, id, trigger); // 404 / 409 before any stream starts
    const stream = createAnalysisStream(id, (events) => executePipeline(id, { trigger, writer: events, deps }));
    return createUIMessageStreamResponse({ stream, headers: { "Cache-Control": "no-store" } });
  });
}
