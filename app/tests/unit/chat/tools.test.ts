import { describe, expect, it, vi } from "vitest";
import { createChatTools, type ChatToolContext } from "@/server/ai/tools";
import { applyThresholds } from "@/server/domain/routing";
import type { CustomerHistory, FinalizedProposal, OrderSnapshot } from "@/shared";
import { HR, jev as jevAnswers, proposal, rules, THRESHOLDS } from "../domain/routing/fixtures";

const order: OrderSnapshot = {
  orderId: 3164,
  orderDate: "2025-10-11",
  status: "completed",
  customerId: 277,
  items: [{ productId: 1, name: "Nexon X15", category: "laptop", quantity: 1 }],
};
const history: CustomerHistory = { priorComplaints: 1, priorReturns: 0, reasonCategories: ["battery issue"], rows: [] };
const noHistory: CustomerHistory = { priorComplaints: 0, priorReturns: 0, reasonCategories: [], rows: [] };

const base: FinalizedProposal = {
  ...proposal({ decision: "reject", citedRuleIds: ["RK-1"], injectionSuspected: false }),
  agentDecision: "reject",
  routing: "human",
  routingReasons: [],
  hardRuleOverride: null,
  conflict: false,
  conflicts: [],
  source: "pipeline",
  sequence: 1,
};

function ctx(over: Partial<ChatToolContext> = {}) {
  const getOrderSnapshot = vi.fn((id: number) => (id === 3164 ? order : null));
  const getCustomerHistory = vi.fn<(id: number, opts?: { excludeCaseId?: string }) => CustomerHistory>((id) => (id === 277 ? history : noHistory));
  const search = vi.fn<ChatToolContext["kb"]["search"]>(() => [{ productId: 1, cardName: "Nexon X15", sectionTitle: "Znane problemy", text: "Bateria", score: 2 }]);
  const accepted: FinalizedProposal[] = [];
  const value: ChatToolContext = {
    caseId: "case-1",
    orders: { getOrderSnapshot, getCustomerHistory },
    kb: { search },
    ruleIds: new Set(["ZW-1", "RK-1", "RK-3", "OG-1"]),
    ruleResults: rules(),
    jev: applyThresholds(jevAnswers({ dec: "accept" }), THRESHOLDS, rules()),
    baseProposal: base,
    flags: { imageUnavailable: false, injectionSuspected: false },
    nextSequence: 2,
    onAccepted: (f) => void accepted.push(f),
    ...over,
  };
  return { value, accepted, getOrderSnapshot, getCustomerHistory, search };
}

interface Executable {
  execute: (i: unknown, o: unknown) => Promise<unknown> | unknown;
  inputSchema: { safeParse(v: unknown): { success: boolean } };
}
const run = (tool: unknown, input: unknown) => (tool as Executable).execute(input, { toolCallId: "t1", messages: [] });
const schemaOf = (tool: unknown) => (tool as Executable).inputSchema;

describe("read-only chat tools", () => {
  it("exposes exactly the four tools of AC-41", () => {
    expect(Object.keys(createChatTools(ctx().value)).sort()).toEqual(["customerHistory", "lookupOrder", "proposeRevision", "searchProductCards"]);
  });

  it("lookupOrder returns the snapshot or found:false", async () => {
    const t = createChatTools(ctx().value);
    expect(await run(t.lookupOrder, { orderId: 3164 })).toMatchObject({ found: true, orderId: 3164, customerId: 277 });
    expect(await run(t.lookupOrder, { orderId: 1 })).toEqual({ found: false });
  });

  it("customerHistory excludes the current case and returns found:false for no history", async () => {
    const c = ctx();
    const t = createChatTools(c.value);
    expect(await run(t.customerHistory, { customerId: 277 })).toMatchObject({ found: true, priorComplaints: 1 });
    expect(c.getCustomerHistory).toHaveBeenCalledWith(277, { excludeCaseId: "case-1" });
    expect(await run(t.customerHistory, { customerId: 5 })).toEqual({ found: false });
  });

  it("searchProductCards returns card sections without scores; empty list when nothing matches", async () => {
    const c = ctx();
    const t = createChatTools(c.value);
    expect(await run(t.searchProductCards, { query: "bateria", productId: 1 })).toEqual({
      results: [{ cardName: "Nexon X15", sectionTitle: "Znane problemy", text: "Bateria" }],
    });
    expect(c.search).toHaveBeenCalledWith("bateria", 1);
    c.search.mockReturnValueOnce([]);
    expect(await run(t.searchProductCards, { query: "nic" })).toEqual({ results: [] });
  });

  it("validates inputs with zod schemas", () => {
    const t = createChatTools(ctx().value);
    expect(schemaOf(t.lookupOrder).safeParse({ orderId: -1 }).success).toBe(false);
    expect(schemaOf(t.lookupOrder).safeParse({ orderId: 3164 }).success).toBe(true);
    expect(schemaOf(t.searchProductCards).safeParse({ query: "a" }).success).toBe(false);
  });
});

const revision = (over: Record<string, unknown> = {}) => ({
  decision: "accept",
  citedRuleIds: ["RK-3"],
  justificationPl: "Klient dosłał paragon.",
  knownIssue: { cited: false, productName: null, text: null, cardVerdict: "not_applicable" },
  ...over,
});

describe("proposeRevision", () => {
  it("accepts a revision that no hard rule contradicts and hands the finalized proposal to onAccepted", async () => {
    const c = ctx();
    const out = (await run(createChatTools(c.value).proposeRevision, revision())) as { accepted: boolean; finalized: FinalizedProposal };
    expect(out.accepted).toBe(true);
    expect(out.finalized).toMatchObject({ decision: "accept", source: "chat", sequence: 2 });
    expect(c.accepted).toHaveLength(1);
    // Fields outside the tool input are inherited from the current proposal.
    expect(out.finalized.imageFindingsPl).toBe(base.imageFindingsPl);
  });

  it("rejects a revision against a hard rule with the Polish reason and does not call onAccepted", async () => {
    const c = ctx({ ruleResults: rules({ caseType: "return", returnWindow: "closed", hardRules: [HR.window!] }) });
    const out = (await run(createChatTools(c.value).proposeRevision, revision({ citedRuleIds: ["ZW-1"] }))) as {
      accepted: boolean;
      reasonPl: string;
      hardRuleId: string;
    };
    expect(out).toMatchObject({ accepted: false, hardRuleId: "HR_RETURN_WINDOW" });
    expect(out.reasonPl).toContain("Termin zwrotu minął");
    expect(c.accepted).toHaveLength(0);
  });

  it("a reject revision is allowed under a rejecting hard rule", async () => {
    const c = ctx({ ruleResults: rules({ hardRules: [HR.window!] }) });
    const out = (await run(createChatTools(c.value).proposeRevision, revision({ decision: "reject", citedRuleIds: ["ZW-1"] }))) as { accepted: boolean };
    expect(out.accepted).toBe(true);
  });

  it("schema rejects unknown rule ids", () => {
    const t = createChatTools(ctx().value);
    expect(schemaOf(t.proposeRevision).safeParse(revision({ citedRuleIds: ["XX-9"] })).success).toBe(false);
    expect(schemaOf(t.proposeRevision).safeParse(revision()).success).toBe(true);
  });
});
