// T16 integration: one chat turn through createChatStream with a scripted streaming model and the real repositories.
import { afterAll, describe, expect, it } from "vitest";
import { createChatStream } from "@/server/ai/chat";
import { closeConnections } from "@/server/db/connections";
import { createHarness } from "../pipeline/harness";
import { chatDeps, messagesFor, readChunks, rowCounts, scriptedModel, seedAnalysedCase, textOf, type ScriptedStep } from "./support";

const h = createHarness();
afterAll(() => {
  closeConnections();
  h.env.cleanup();
});

const KNOWN_ISSUE = { cited: false, productName: null, text: null, cardVerdict: "not_applicable" };

async function turn(caseId: string, text: string, steps: ScriptedStep[]) {
  const model = scriptedModel(steps);
  const deps = chatDeps(h, () => ({ model, modelId: "mock/agent" }));
  const chunks = await readChunks(createChatStream({ caseId, messages: messagesFor(h, caseId, text), deps }));
  return { chunks, model };
}

describe("chat turn", () => {
  it("read-only tools change no row in the data tables; only the two chat messages are added", async () => {
    const caseId = seedAnalysedCase(h);
    const before = rowCounts(h);
    const { chunks } = await turn(caseId, "Sprawdź historię klienta i zamówienie", [
      {
        toolCalls: [
          { name: "customerHistory", input: { customerId: 277 } },
          { name: "lookupOrder", input: { orderId: 3164 } },
          { name: "searchProductCards", input: { query: "bateria", productId: 1 } },
        ],
      },
      { text: "Klient ma wcześniejsze zgłoszenia." },
    ]);
    const after = rowCounts(h);
    expect({ ...after, chat_messages: 0 }).toEqual({ ...before, chat_messages: 0 });
    expect(after.chat_messages).toBe(before.chat_messages! + 2);
    const types = chunks.map((c) => c.type);
    expect(types).toContain("tool-input-available");
    expect(types).toContain("tool-output-available");
    expect(types.at(-1)).toBe("finish");
    expect(chunks.filter((c) => c.type === "data-panel")).toHaveLength(0);
    const stored = h.cases.getMessages(caseId);
    expect(stored.at(-2)).toMatchObject({ role: "user" });
    expect(textOf(stored.at(-1)!)).toBe("Klient ma wcześniejsze zgłoszenia.");
    expect(stored.at(-1)!.parts.some((p) => String(p.type).startsWith("tool-"))).toBe(true);
  });

  it("streams a message start with the same id that is stored", async () => {
    const caseId = seedAnalysedCase(h);
    const { chunks } = await turn(caseId, "Dzień dobry", [{ text: "Odpowiedź." }]);
    const start = chunks.find((c) => c.type === "start")!;
    expect(h.cases.getMessages(caseId).at(-1)!.id).toBe(start.messageId);
  });

  it("the model receives the dossier in its instructions and the history without the analysis message", async () => {
    const caseId = seedAnalysedCase(h);
    const { model } = await turn(caseId, "Pytanie o sprawę", [{ text: "Ok." }]);
    const call = model.doStreamCalls[0]!;
    const system = call.prompt.find((m) => m.role === "system");
    expect(JSON.stringify(system)).toContain("Nexon X15");
    expect(JSON.stringify(system)).toContain("Analiza: propozycja odrzucenia");
    const roles = call.prompt.map((m) => m.role);
    expect(roles.filter((r) => r === "user")).toHaveLength(1);
    expect(roles).not.toContain("assistant");
    expect(Object.keys(call.tools ?? []).length).toBe(4);
  });

  it("day-20 return: a revision to accept is rejected by the hard rule and no proposal row is written", async () => {
    const caseId = seedAnalysedCase(h, { hardRule: "window" });
    const before = rowCounts(h);
    const { chunks } = await turn(caseId, "Klient prosi o wyjątek", [
      {
        toolCalls: [
          {
            name: "proposeRevision",
            input: { decision: "accept", citedRuleIds: ["ZW-1"], justificationPl: "Wyjątek.", knownIssue: KNOWN_ISSUE },
          },
        ],
      },
      { text: "Nie mogę zmienić decyzji: termin zwrotu minął." },
    ]);
    expect(rowCounts(h).case_proposals).toBe(before.case_proposals);
    const out = chunks.find((c) => c.type === "tool-output-available") as unknown as { output: { accepted: boolean; reasonPl: string } };
    expect(out.output.accepted).toBe(false);
    expect(out.output.reasonPl).toContain("Termin zwrotu minął");
    expect(chunks.filter((c) => c.type === "data-panel")).toHaveLength(0);
    expect(h.cases.getCurrentProposal(caseId)!.proposal.sequence).toBe(1);
  });

  it("accepted revision: proposal seq 2 with source chat, a data-panel in the stream and in the stored message", async () => {
    const caseId = seedAnalysedCase(h);
    const { chunks } = await turn(caseId, "Klient dosłał paragon", [
      {
        toolCalls: [
          {
            name: "proposeRevision",
            input: { decision: "accept", citedRuleIds: ["RK-3"], justificationPl: "Paragon potwierdza zakup.", knownIssue: KNOWN_ISSUE },
          },
        ],
      },
      { text: "Zmieniłem propozycję na uznanie." },
    ]);
    const current = h.cases.getCurrentProposal(caseId)!.proposal;
    expect(current).toMatchObject({ sequence: 2, source: "chat", decision: "accept" });
    const panel = chunks.find((c) => c.type === "data-panel") as unknown as { data: { proposal: { sequence: number; source: string } } };
    expect(panel.data.proposal).toMatchObject({ sequence: 2, source: "chat" });
    const stored = h.cases.getMessages(caseId).at(-1)!;
    expect(stored.parts.some((p) => p.type === "data-panel")).toBe(true);
    expect(chunks.at(-1)!.type).toBe("finish");
    // Panel is written before finish, after the model text.
    const types = chunks.map((c) => c.type);
    expect(types.lastIndexOf("data-panel")).toBeLessThan(types.length - 1);
  });

  it("a final decision saved during the turn prevents the revision from being stored", async () => {
    const caseId = seedAnalysedCase(h);
    const model = scriptedModel([
      {
        toolCalls: [{ name: "proposeRevision", input: { decision: "accept", citedRuleIds: ["RK-3"], justificationPl: "x", knownIssue: KNOWN_ISSUE } }],
      },
      { text: "Gotowe." },
    ]);
    const deps = chatDeps(h, () => ({ model, modelId: "m" }));
    h.cases.saveFinalDecision(caseId, { finalDecision: "reject", decisionSource: "ai" });
    await readChunks(createChatStream({ caseId, messages: messagesFor(h, caseId, "Zmień"), deps }));
    expect(h.cases.getCurrentProposal(caseId)!.proposal.sequence).toBe(1);
  });

  it("a model failure streams an error chunk, stores only the user message and writes no proposal", async () => {
    const caseId = seedAnalysedCase(h);
    const deps = chatDeps(h, () => {
      throw new Error("boom: secret details");
    });
    const chunks = await readChunks(createChatStream({ caseId, messages: messagesFor(h, caseId, "Pytanie"), deps }));
    const err = chunks.find((c) => c.type === "error") as unknown as { errorText: string };
    expect(err.errorText).not.toContain("secret");
    const stored = h.cases.getMessages(caseId);
    expect(stored.at(-1)).toMatchObject({ role: "user" });
    expect(h.cases.getCurrentProposal(caseId)!.proposal.sequence).toBe(1);
  });
});
