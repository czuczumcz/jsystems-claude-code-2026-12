import { createUIMessageStreamResponse, safeValidateUIMessages } from "ai";
import { z } from "zod";
import { createAnalysisStream } from "@/server/ai/stream";
import { getCaseServiceDeps } from "@/server/services/case-service";
import { ApiException, respond } from "@/server/services/case-service/http";
import { claimRun, executePipeline, getPipelineDeps } from "@/server/services/pipeline-service";
import { dataPartSchemas } from "@/shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Image 2 x 20 s + Jev (3 x 10 s plus backoff) + agent 2 x 30 s, with headroom (ADR-002 §3.1). Ignored by `next start`.
export const maxDuration = 180;

const BodySchema = z.object({
  trigger: z.enum(["analyze", "retry", "message"]),
  messages: z.array(z.unknown()).optional(),
});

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

    if (body.data.trigger === "message") {
      // TODO(T16): follow-up chat branch (history from the database, validateUIMessages, tools, revision persistence, lock check).
      throw new ApiException(501, "NOT_IMPLEMENTED", "Rozmowa uzupełniająca nie jest jeszcze dostępna.");
    }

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
