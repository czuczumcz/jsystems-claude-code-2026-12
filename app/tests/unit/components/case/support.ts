import { readUIMessageStream, type UIMessage } from "ai";
import { readFileSync } from "node:fs";
import type { CaseUIDataTypes, CaseView, PanelData } from "@/shared";

export type TestMessage = UIMessage<unknown, CaseUIDataTypes>;

interface Capture {
  status: number;
  body: string;
}

const readCapture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/captures/${name}.json`, "utf8")) as Capture & { body: unknown };

/** Raw SSE text of the real analyze stream (T15 capture). */
export const analyzeSse = (): string => (readCapture("ui-stream-analyze") as Capture).body;

/** The JSON chunks of an SSE body (`data: {...}` lines; `[DONE]` skipped). */
export function sseChunks(sse: string): unknown[] {
  return sse
    .split("\n")
    .filter((l) => l.startsWith("data: ") && !l.includes("[DONE]"))
    .map((l) => JSON.parse(l.slice(6)));
}

/** Folds SSE chunks into the final UI message exactly as `useChat` does. */
export async function messageFromSse(sse: string): Promise<TestMessage> {
  const chunks = sseChunks(sse);
  const stream = new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(chunk);
      c.close();
    },
  });
  let last: TestMessage | undefined;
  for await (const m of readUIMessageStream({ stream: stream as never })) last = m as TestMessage;
  if (!last) throw new Error("empty stream");
  return last;
}

export async function capturePanel(): Promise<PanelData> {
  const message = await messageFromSse(analyzeSse());
  const part = message.parts.find((p) => p.type === "data-panel");
  if (!part || part.type !== "data-panel") throw new Error("no panel part in capture");
  return part.data;
}

export const sseResponse = (body: string | ReadableStream<Uint8Array>, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/event-stream" } });

export const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A stream that stays open until `finish()`; `push` writes raw SSE text. */
export function openSse() {
  const enc = new TextEncoder();
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start: (c) => void (ctrl = c) });
  return {
    stream,
    push: (text: string) => ctrl.enqueue(enc.encode(text)),
    finish: () => ctrl.close(),
  };
}

/** jsdom lacks the observers the message scroller relies on. */
export function installDomStubs() {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  const g = globalThis as Record<string, unknown>;
  g.ResizeObserver ??= Observer;
  g.IntersectionObserver ??= Observer;
  Element.prototype.scrollTo ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
}

export async function captureView(overrides: Partial<CaseView> = {}): Promise<CaseView> {
  const panel = await capturePanel();
  const message = await messageFromSse(analyzeSse());
  return {
    id: "case-123",
    createdAt: "2026-07-01T10:15:00.000Z",
    businessDate: "2026-07-01",
    analysisStatus: "done",
    form: {
      caseType: "complaint",
      orderId: 4868,
      productId: 1,
      customerId: 17,
      category: "laptop",
      modelName: "Laptop Alfa 15",
      formPurchaseDate: "2025-10-11",
      effectivePurchaseDate: "2025-10-11",
      reasonCategory: "battery issue",
      description: "Bateria rozładowuje się po dwóch godzinach.",
    },
    image: { width: 800, height: 600, bytes: 50_000, originalType: "image/webp" },
    warnings: [],
    steps: [],
    ruleResults: panel.ruleResults,
    imageAnalysis: panel.imageAnalysis,
    jev: panel.jev,
    currentProposal: panel.proposal,
    proposalId: 1,
    proposalCount: 1,
    finalDecision: null,
    messages: [{ id: message.id, role: "assistant", parts: message.parts as never }],
    ...overrides,
  };
}
