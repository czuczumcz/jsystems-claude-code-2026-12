// T16 integration: the three real chat-turn recordings (tests/fixtures/recordings/chat-*.json) replayed through the
// real chat code and repositories. The streamed SSE bodies are served verbatim, one exchange per model step.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createChatStream } from "@/server/ai/chat";
import { createModelFactory } from "@/server/ai/models/factory";
import { closeConnections } from "@/server/db/connections";
import { createHarness } from "../pipeline/harness";
import { chatDeps, messagesFor, readChunks, rowCounts, seedAnalysedCase, textOf, type Chunk } from "./support";

const h = createHarness();
afterAll(() => {
  closeConnections();
  h.env.cleanup();
});

interface Exchange {
  status: number;
  headers: Record<string, string>;
  body: string;
  request: { body: { stream?: boolean; tools?: unknown[] } };
}
interface ChatRecording {
  scenario: string;
  userMessage: string;
  toolCalls: string[];
  reply: string;
  exchanges: Exchange[];
}
const load = (name: string): ChatRecording =>
  JSON.parse(readFileSync(path.resolve(process.cwd(), "tests/fixtures/recordings", name), "utf8")) as ChatRecording;

function replayDeps(rec: ChatRecording) {
  let i = 0;
  const requests: Array<{ stream?: boolean; tools?: unknown[] }> = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)) as never);
    const ex = rec.exchanges[Math.min(i++, rec.exchanges.length - 1)]!;
    return new Response(ex.body, { status: ex.status, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  const { getModel } = createModelFactory({
    config: { models: { vision: "x", agent: "vendor/agent", analytics: "y" }, agentReasoningEffort: "medium" },
    apiKey: "test-key",
    fetch: fetchImpl,
  });
  return { deps: chatDeps(h, () => getModel("agent")), requests };
}

async function replay(rec: ChatRecording, caseId: string) {
  const { deps, requests } = replayDeps(rec);
  const chunks = await readChunks(createChatStream({ caseId, messages: messagesFor(h, caseId, rec.userMessage), deps }));
  return { chunks, requests };
}
const types = (chunks: Chunk[]) => chunks.map((c) => c.type);

describe("recorded chat turns", () => {
  it("every recording is complete: real 200 streams, no key, a reply", () => {
    for (const name of ["chat-tool-history.json", "chat-revision.json", "chat-offtopic.json"]) {
      const rec = load(name);
      const raw = readFileSync(path.resolve(process.cwd(), "tests/fixtures/recordings", name), "utf8");
      expect(raw).not.toContain("sk-or-");
      expect(rec.exchanges.length).toBeGreaterThan(0);
      for (const ex of rec.exchanges) {
        expect(ex.status).toBe(200);
        expect(ex.request.body.stream).toBe(true);
        expect(typeof ex.body).toBe("string");
        expect(ex.body).toContain("data: ");
      }
      expect(rec.reply.length).toBeGreaterThan(0);
    }
  });

  it("(a) a tool turn: customerHistory is called, its result streams, the reply is stored, no data row changes", async () => {
    const rec = load("chat-tool-history.json");
    expect(rec.toolCalls).toEqual(["customerHistory"]);
    const caseId = seedAnalysedCase(h);
    const before = rowCounts(h);
    const { chunks, requests } = await replay(rec, caseId);
    const t = types(chunks);
    expect(t).toContain("tool-input-available");
    expect(t).toContain("tool-output-available");
    expect(chunks.find((c) => c.type === "tool-input-available")).toMatchObject({ toolName: "customerHistory" });
    expect(t.filter((x) => x === "text-delta").length).toBeGreaterThan(0);
    expect(t.at(-1)).toBe("finish");
    expect(requests).toHaveLength(2);
    expect(requests[0]!.tools).toHaveLength(4);
    const after = rowCounts(h);
    expect({ ...after, chat_messages: 0 }).toEqual({ ...before, chat_messages: 0 });
    const stored = h.cases.getMessages(caseId);
    expect(stored.at(-1)!.parts.some((p) => p.type === "tool-customerHistory")).toBe(true);
    expect(textOf(stored.at(-1)!)).toBe(rec.reply);
  });

  it("(b) a revision turn: proposeRevision is accepted, proposal seq 2 has source chat, the panel streams", async () => {
    const rec = load("chat-revision.json");
    expect(rec.toolCalls).toEqual(["proposeRevision"]);
    const caseId = seedAnalysedCase(h);
    const { chunks } = await replay(rec, caseId);
    const out = chunks.find((c) => c.type === "tool-output-available") as unknown as { output: { accepted: boolean } };
    expect(out.output.accepted).toBe(true);
    const current = h.cases.getCurrentProposal(caseId)!.proposal;
    expect(current).toMatchObject({ sequence: 2, source: "chat", decision: "accept" });
    const panel = chunks.find((c) => c.type === "data-panel") as unknown as { data: { proposal: { sequence: number; source: string } } };
    expect(panel.data.proposal).toMatchObject({ sequence: 2, source: "chat" });
    expect(textOf(h.cases.getMessages(caseId).at(-1)!)).toBe(rec.reply);
  });

  it("(b2) the same recorded revision on a case with a rejecting hard rule is rejected: no proposal row", async () => {
    const rec = load("chat-revision.json");
    const caseId = seedAnalysedCase(h, { hardRule: "window" });
    const before = rowCounts(h);
    const { chunks } = await replay(rec, caseId);
    const out = chunks.find((c) => c.type === "tool-output-available") as unknown as { output: { accepted: boolean; reasonPl: string } };
    expect(out.output.accepted).toBe(false);
    expect(out.output.reasonPl).toContain("Termin zwrotu minął");
    expect(rowCounts(h).case_proposals).toBe(before.case_proposals);
    expect(chunks.some((c) => c.type === "data-panel")).toBe(false);
  });

  it("(c) off-topic: no tool call, a short scope reply, no panel, no proposal change (AC-43)", async () => {
    const rec = load("chat-offtopic.json");
    expect(rec.toolCalls).toEqual([]);
    const caseId = seedAnalysedCase(h);
    const before = rowCounts(h);
    const { chunks } = await replay(rec, caseId);
    const t = types(chunks);
    expect(t.some((x) => x.startsWith("tool-"))).toBe(false);
    expect(t).not.toContain("data-panel");
    const reply = textOf(h.cases.getMessages(caseId).at(-1)!);
    expect(reply.length).toBeGreaterThan(0);
    expect(reply.length).toBeLessThanOrEqual(200);
    expect(reply).toMatch(/wyłącznie tą sprawą/i);
    expect(rowCounts(h).case_proposals).toBe(before.case_proposals);
  });
});
