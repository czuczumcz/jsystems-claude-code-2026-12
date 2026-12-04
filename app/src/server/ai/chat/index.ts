import { randomUUID } from "node:crypto";
import {
  convertToModelMessages,
  createUIMessageStream,
  isStepCount,
  safeValidateUIMessages,
  streamText,
  toUIMessageStream,
  type InferUIMessageChunk,
  type UIMessageStreamWriter,
} from "ai";
import type { CaseRepository } from "@/server/db/repositories/case-repository";
import type { OrderReadRepository } from "@/server/db/repositories/order-read-repository";
import { detectInjection } from "@/server/domain/injection";
import type { KnowledgeBase } from "@/server/kb";
import type { Policies } from "@/server/policies";
import { dataPartSchemas, type CaseView, type FinalizedProposal, type PanelData, type StoredMessage } from "@/shared";
import type { ResolvedModel } from "../models";
import { analysisMessageId, PANEL_PART_ID, type CaseUIMessage } from "../stream";
import { createChatTools } from "../tools";
import { buildChatInstructions } from "./instructions";

export { buildDossier, type DossierInput, type DossierView } from "./dossier";
export { buildChatInstructions, CHAT_INSTRUCTIONS, CHAT_SCOPE_REPLY } from "./instructions";

// Follow-up chat turn (ADR-001 §3.7, PRD 4.6, AC-39..AC-43). The dossier and the policy are rebuilt from the database
// each turn (D-001-5); the client contributes only its new message.

export const CHAT_MAX_STEPS = 6;
export const CHAT_STREAM_ERROR = "Wystąpił błąd podczas odpowiedzi. Spróbuj ponownie.";

export interface ChatDeps {
  cases: Pick<CaseRepository, "getCaseView" | "appendMessages" | "saveProposal" | "getFinalDecision">;
  orders: Pick<OrderReadRepository, "getOrderSnapshot" | "getCustomerHistory">;
  kb: Pick<KnowledgeBase, "search">;
  policies: Pick<Policies, "forCaseType" | "ruleIds">;
  timeouts: { agentMs: number };
  models: { agent(): ResolvedModel };
}

export interface ChatTurnInput {
  caseId: string;
  /** Stored history plus the new user message (last), already validated. */
  messages: CaseUIMessage[];
  writer: Pick<UIMessageStreamWriter<CaseUIMessage>, "write">;
  deps: ChatDeps;
}

export interface ChatTurnResult {
  ok: boolean;
  /** The revision stored by this turn, if any. */
  revision: FinalizedProposal | null;
}

const textOf = (m: { parts: Array<{ type: string; text?: string }> } | undefined): string | null =>
  m ? m.parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("") : null;

/** The side panel after a stored revision (same shape as the analysis panel). */
export function panelFromView(view: CaseView): PanelData {
  const avail = (step: "image" | "jev" | "agent"): PanelData["steps"]["image"] => {
    const s = view.steps.find((x) => x.step === step);
    return s === undefined ? "pending" : s.status === "ok" ? "ok" : s.status === "failed" ? "unavailable" : "skipped";
  };
  const p = view.currentProposal;
  return {
    ruleResults: view.ruleResults,
    jev: view.jev,
    imageAnalysis: view.imageAnalysis,
    steps: { image: avail("image"), jev: avail("jev"), agent: avail("agent") },
    routing: p ? p.routing : null,
    routingReasons: p ? p.routingReasons : [],
    proposal: p,
    warnings: view.warnings,
  };
}

function makeTools(caseId: string, view: CaseView, deps: ChatDeps, onAccepted: (f: FinalizedProposal) => void) {
  if (view.ruleResults === null) throw new Error("Case has no rule results; analysis is not finished");
  return createChatTools({
    caseId,
    orders: deps.orders,
    kb: deps.kb,
    ruleIds: deps.policies.ruleIds,
    ruleResults: view.ruleResults,
    jev: view.jev,
    baseProposal: view.currentProposal,
    flags: {
      imageUnavailable: view.steps.find((s) => s.step === "image")?.status !== "ok",
      injectionSuspected: detectInjection(view.form.description, view.imageAnalysis?.visibleText ?? "").suspected,
    },
    nextSequence: (view.currentProposal?.sequence ?? 0) + 1,
    onAccepted,
  });
}

/** `validateUIMessages` against the data-part and tool schemas (ADR-001 §3.6); false when a message is malformed. */
export async function validateChatMessages(caseId: string, view: CaseView, deps: ChatDeps, messages: unknown[]): Promise<boolean> {
  const tools = makeTools(caseId, view, deps, () => {});
  const checked = await safeValidateUIMessages({ messages, dataSchemas: dataPartSchemas, tools: tools as never });
  return checked.success;
}

export async function runChatTurn({ caseId, messages, writer, deps }: ChatTurnInput): Promise<ChatTurnResult> {
  const userMessage = messages.at(-1);
  if (!userMessage || userMessage.role !== "user") throw new Error("runChatTurn: the last message must be the user's");
  const assistantId = `chat-${randomUUID()}`;
  writer.write({ type: "start", messageId: assistantId });

  let accepted: FinalizedProposal | null = null;
  const parts: StoredMessage["parts"] = [];
  let ok = true;

  try {
    const view = deps.cases.getCaseView(caseId);
    if (!view || view.ruleResults === null) throw new Error("Case has no rule results; analysis is not finished");
    const instructions = buildChatInstructions({
      view,
      firstMessage: textOf(view.messages.find((m) => m.id === analysisMessageId(caseId)) as never),
      policies: deps.policies,
    });
    const tools = makeTools(caseId, view, deps, (finalized) => {
      accepted = finalized;
    });

    // The analysis message is already in the dossier; technical parts (progress, panel) are not model context.
    const history = messages.filter((m) => m.id !== analysisMessageId(caseId));
    const modelMessages = (await convertToModelMessages(history, { tools, ignoreIncompleteToolCalls: true })).filter(
      (m) => typeof m.content === "string" || m.content.length > 0,
    );

    const resolved = deps.models.agent();
    const result = streamText({
      model: resolved.model,
      instructions,
      messages: modelMessages,
      tools,
      stopWhen: isStepCount(CHAT_MAX_STEPS),
      abortSignal: AbortSignal.timeout(deps.timeouts.agentMs * 2),
      maxRetries: 0,
      ...(resolved.providerOptions ? { providerOptions: resolved.providerOptions } : {}),
    });

    let endOk = true;
    const ui = toUIMessageStream({
      stream: result.stream,
      sendStart: false,
      sendFinish: false,
      onError: () => CHAT_STREAM_ERROR,
      onEnd: ({ responseMessage, outcome }) => {
        parts.push(...(responseMessage.parts as StoredMessage["parts"]));
        endOk = outcome.status === "completed";
      },
    });
    for await (const chunk of ui as unknown as AsyncIterable<InferUIMessageChunk<CaseUIMessage>>) {
      if (chunk.type === "error") ok = false;
      writer.write(chunk);
    }
    ok = ok && endOk;

    if (ok && accepted !== null && deps.cases.getFinalDecision(caseId) === null) {
      const revision: Partial<FinalizedProposal> = { ...(accepted as FinalizedProposal) };
      delete revision.sequence;
      delete revision.source;
      deps.cases.saveProposal(caseId, revision as Omit<FinalizedProposal, "sequence" | "source">, "chat");
      const fresh = deps.cases.getCaseView(caseId);
      if (fresh) {
        const data = panelFromView(fresh);
        writer.write({ type: "data-panel", id: PANEL_PART_ID, data });
        parts.push({ type: "data-panel", id: PANEL_PART_ID, data });
      }
    } else {
      accepted = null;
    }
  } catch (error) {
    console.error("[chat] turn failed", error instanceof Error ? error.message : "unknown error");
    ok = false;
    accepted = null;
    writer.write({ type: "error", errorText: CHAT_STREAM_ERROR });
  }

  // The user message is kept even when the reply failed; an empty assistant message is not stored.
  const stored: StoredMessage[] = [userMessage as StoredMessage];
  if (parts.length > 0) stored.push({ id: assistantId, role: "assistant", parts });
  deps.cases.appendMessages(caseId, stored);
  writer.write({ type: "finish" });
  return { ok, revision: accepted };
}

/** The response stream of a `message` request. */
export function createChatStream(input: Omit<ChatTurnInput, "writer">): ReadableStream<InferUIMessageChunk<CaseUIMessage>> {
  return createUIMessageStream<CaseUIMessage>({
    execute: async ({ writer }) => {
      await runChatTurn({ ...input, writer });
    },
    onError: () => CHAT_STREAM_ERROR,
  });
}
