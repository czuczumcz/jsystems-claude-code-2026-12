import { describe, expect, it } from "vitest";
import {
  analysisMessageId,
  buildAnalysisMessage,
  createAnalysisStream,
  createPipelineEvents,
  ERROR_PART_ID,
  PANEL_PART_ID,
  PROGRESS_PART_ID,
  TEXT_PART_ID,
} from "@/server/ai/stream";
import { dataPartSchemas, type PanelData, type ProgressData } from "@/shared";

const progress: ProgressData = { steps: { image: "done", rules: "done", jev: "running", agent: "waiting" } };
const panel: PanelData = {
  ruleResults: null,
  jev: null,
  imageAnalysis: null,
  steps: { image: "ok", jev: "pending", agent: "pending" },
  routing: "human",
  routingReasons: [],
  proposal: null,
  warnings: [],
};

describe("createPipelineEvents", () => {
  it("writes progress and panel as non-transient parts with fixed ids (reconciled in place)", () => {
    const written: unknown[] = [];
    const events = createPipelineEvents({ write: (p) => void written.push(p) });
    events.progress(progress);
    events.progress({ steps: { ...progress.steps, jev: "done" } });
    events.panel(panel);
    expect(written).toEqual([
      { type: "data-progress", id: PROGRESS_PART_ID, data: progress },
      { type: "data-progress", id: PROGRESS_PART_ID, data: { steps: { ...progress.steps, jev: "done" } } },
      { type: "data-panel", id: PANEL_PART_ID, data: panel },
    ]);
    for (const p of written as Array<{ transient?: boolean }>) expect(p.transient).toBeUndefined();
  });

  it("streams text as text-start, deltas of about four words and text-end, joining back to the original", () => {
    const written: Array<{ type: string; id?: string; delta?: string }> = [];
    const text = "Dzień dobry, przeanalizowałem zgłoszenie. Poniżej propozycja decyzji wraz z uzasadnieniem.\n\nDecyzja: Uznany";
    createPipelineEvents({ write: (p) => void written.push(p as never) }).text(text);
    expect(written[0]).toEqual({ type: "text-start", id: TEXT_PART_ID });
    expect(written.at(-1)).toEqual({ type: "text-end", id: TEXT_PART_ID });
    const deltas = written.filter((w) => w.type === "text-delta");
    expect(deltas.length).toBeGreaterThan(2);
    expect(deltas.map((d) => d.delta).join("")).toBe(text);
  });

  it("writes errors as a data-error part", () => {
    const written: unknown[] = [];
    createPipelineEvents({ write: (p) => void written.push(p) }).error({ code: "X", messagePl: "Błąd" });
    expect(written).toEqual([{ type: "data-error", id: ERROR_PART_ID, data: { code: "X", messagePl: "Błąd" } }]);
  });
});

describe("buildAnalysisMessage", () => {
  it("stores progress, panel and text in stream order, valid against the shared data schemas", () => {
    const m = buildAnalysisMessage({ caseId: "c1", progress, panel, text: "Treść", error: null });
    expect(m.id).toBe(analysisMessageId("c1"));
    expect(m.role).toBe("assistant");
    expect(m.parts.map((p) => p.type)).toEqual(["data-progress", "data-panel", "text"]);
    expect(dataPartSchemas.progress.safeParse(m.parts[0]!.data).success).toBe(true);
    expect(dataPartSchemas.panel.safeParse(m.parts[1]!.data).success).toBe(true);
    expect(m.parts[2]).toEqual({ type: "text", text: "Treść", state: "done" });
  });

  it("stores the error instead of text when the agent failed", () => {
    const m = buildAnalysisMessage({ caseId: "c1", progress, panel, text: null, error: { code: "PROPOSAL_FAILED", messagePl: "Nie udało się" } });
    expect(m.parts.map((p) => p.type)).toEqual(["data-progress", "data-panel", "data-error"]);
  });
});

describe("createAnalysisStream", () => {
  async function collect(stream: ReadableStream<unknown>) {
    const out: Array<{ type: string; [k: string]: unknown }> = [];
    const reader = stream.getReader();
    for (;;) {
      const r = await reader.read();
      if (r.done) return out;
      out.push(r.value as never);
    }
  }

  it("wraps what run writes in start (stable message id) and finish", async () => {
    const chunks = await collect(createAnalysisStream("c1", async (e) => e.progress(progress)));
    expect(chunks.map((c) => c.type)).toEqual(["start", "data-progress", "finish"]);
    expect(chunks[0]).toMatchObject({ messageId: analysisMessageId("c1") });
  });

  it("turns an unexpected throw into a generic error chunk without leaking the message", async () => {
    const chunks = await collect(
      createAnalysisStream("c1", async () => {
        throw new Error("secret internal detail");
      }),
    );
    const error = chunks.find((c) => c.type === "error");
    expect(error?.errorText).toBe("Wystąpił błąd podczas analizy. Spróbuj ponownie.");
    expect(JSON.stringify(chunks)).not.toContain("secret internal detail");
  });
});
