import { createUIMessageStream, type InferUIMessageChunk, type UIMessage, type UIMessageStreamWriter } from "ai";
import type { CaseUIDataTypes, ErrorData, PanelData, ProgressData, StoredMessage } from "@/shared";
import { chunkText } from "../compose-first-message";

// UI message stream helpers for the analysis route (ADR-001 §3.6, T13 spike resolution).
// The stream is one assistant message with a stable id: `data-progress` and `data-panel` use fixed part ids, so a
// rewrite updates the same part in place (non-transient: the final state is what a reload shows), followed by the
// composed first message as `text-*` chunks or a `data-error` part. `buildAnalysisMessage` produces the stored
// message from the same parts, so a reload shows exactly what was streamed.

export type CaseUIMessage = UIMessage<unknown, CaseUIDataTypes>;

export const PROGRESS_PART_ID = "progress";
export const PANEL_PART_ID = "panel";
export const ERROR_PART_ID = "error";
export const TEXT_PART_ID = "first-message";

/** Stable id of the first assistant message of a case; a retry updates the same stored message. */
export const analysisMessageId = (caseId: string): string => `analysis-${caseId}`;

/** What the pipeline reports while it runs. Absent in headless runs (eval). */
export interface PipelineEvents {
  progress(data: ProgressData): void;
  panel(data: PanelData): void;
  error(data: ErrorData): void;
  /** Streams the composed message in chunks of a few words (AC-35). */
  text(text: string): void;
}

type ChunkWriter = Pick<UIMessageStreamWriter<CaseUIMessage>, "write">;

export function createPipelineEvents(writer: ChunkWriter, wordsPerChunk = 4): PipelineEvents {
  return {
    progress: (data) => writer.write({ type: "data-progress", id: PROGRESS_PART_ID, data }),
    panel: (data) => writer.write({ type: "data-panel", id: PANEL_PART_ID, data }),
    error: (data) => writer.write({ type: "data-error", id: ERROR_PART_ID, data }),
    text(text) {
      writer.write({ type: "text-start", id: TEXT_PART_ID });
      for (const delta of chunkText(text, wordsPerChunk)) writer.write({ type: "text-delta", id: TEXT_PART_ID, delta });
      writer.write({ type: "text-end", id: TEXT_PART_ID });
    },
  };
}

export const ANALYSIS_STREAM_ERROR = "Wystąpił błąd podczas analizy. Spróbuj ponownie.";

/**
 * The response stream of an analyze/retry request: `start` (with the stable message id), whatever `run` writes,
 * then `finish`. `run` should report its own failures as `data-error`; anything it throws becomes an `error` chunk
 * with a generic Polish text (internal details are not sent to the client).
 */
export function createAnalysisStream(caseId: string, run: (events: PipelineEvents) => Promise<unknown>): ReadableStream<InferUIMessageChunk<CaseUIMessage>> {
  return createUIMessageStream<CaseUIMessage>({
    execute: async ({ writer }) => {
      writer.write({ type: "start", messageId: analysisMessageId(caseId) });
      await run(createPipelineEvents(writer));
      writer.write({ type: "finish" });
    },
    onError: () => ANALYSIS_STREAM_ERROR,
  });
}

export interface AnalysisMessageInput {
  caseId: string;
  progress: ProgressData;
  panel: PanelData;
  /** The composed first message; absent when the agent failed. */
  text: string | null;
  error: ErrorData | null;
}

/** The stored assistant message: the same parts, in the same order, as the stream. */
export function buildAnalysisMessage(input: AnalysisMessageInput): StoredMessage {
  const parts: StoredMessage["parts"] = [
    { type: "data-progress", id: PROGRESS_PART_ID, data: input.progress },
    { type: "data-panel", id: PANEL_PART_ID, data: input.panel },
  ];
  if (input.text !== null) parts.push({ type: "text", text: input.text, state: "done" });
  if (input.error !== null) parts.push({ type: "data-error", id: ERROR_PART_ID, data: input.error });
  return { id: analysisMessageId(input.caseId), role: "assistant", parts };
}
