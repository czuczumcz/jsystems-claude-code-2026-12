import { tool } from "ai";
import { z } from "zod";
import { validateRevision } from "@/server/domain/routing";
import type { KnowledgeBase } from "@/server/kb";
import type { OrderReadRepository } from "@/server/db/repositories/order-read-repository";
import type { FinalizedProposal, InterpretedJev, Proposal, RuleResults } from "@/shared";
import { buildProposalSchema } from "../schemas/proposal";

// Chat tools (ADR-001 §5, PRD AC-41). The first three are read-only lookups; `proposeRevision` is a pure validation
// against the stored rule results and Jev answers. It writes nothing: an accepted revision is handed to `onAccepted`
// and the chat turn stores it after the stream (ADR-001 §3.7).

export interface ChatToolContext {
  caseId: string;
  orders: Pick<OrderReadRepository, "getOrderSnapshot" | "getCustomerHistory">;
  kb: Pick<KnowledgeBase, "search">;
  /** Rule IDs parsed from the policy files; a revision may cite only these. */
  ruleIds: ReadonlySet<string>;
  ruleResults: RuleResults;
  jev: InterpretedJev | null;
  /** The current proposal: a revision inherits the fields the tool does not take (image findings, next steps). */
  baseProposal: FinalizedProposal | null;
  flags: { imageUnavailable: boolean; injectionSuspected: boolean };
  /** Sequence the revision would get (current + 1). */
  nextSequence: number;
  onAccepted(finalized: FinalizedProposal): void;
}

export function createChatTools(ctx: ChatToolContext) {
  const revisionInput = buildProposalSchema(ctx.ruleIds).pick({
    decision: true,
    citedRuleIds: true,
    justificationPl: true,
    knownIssue: true,
  });

  return {
    lookupOrder: tool({
      description: "Wyszukuje zamówienie po numerze: data, status, pozycje (produkt, kategoria, ilość) i numer klienta. Tylko odczyt.",
      inputSchema: z.object({ orderId: z.number().int().positive().describe("Numer zamówienia") }),
      execute: ({ orderId }) => {
        const order = ctx.orders.getOrderSnapshot(orderId);
        return order ? { found: true as const, ...order } : { found: false as const };
      },
    }),

    customerHistory: tool({
      description:
        "Historia reklamacji i zwrotów klienta (do 50 wierszy: typ, kategoria przyczyny, data, produkt, decyzja), bez bieżącej sprawy. Tylko odczyt.",
      inputSchema: z.object({ customerId: z.number().int().positive().describe("Numer klienta") }),
      execute: ({ customerId }) => {
        const history = ctx.orders.getCustomerHistory(customerId, { excludeCaseId: ctx.caseId });
        const empty = history.rows.length === 0 && history.priorComplaints === 0 && history.priorReturns === 0;
        return empty ? { found: false as const } : { found: true as const, ...history };
      },
    }),

    searchProductCards: tool({
      description: "Przeszukuje karty produktów (znane problemy, gwarancja, zwroty). Zwraca do 3 fragmentów kart. Tylko odczyt.",
      inputSchema: z.object({
        query: z.string().min(2).max(200).describe("Fraza do wyszukania"),
        productId: z.number().int().positive().optional().describe("Numer produktu, aby wzmocnić wyniki z jego karty"),
      }),
      execute: ({ query, productId }) => ({
        results: ctx.kb
          .search(query, productId)
          .slice(0, 3)
          .map((h) => ({ cardName: h.cardName, sectionTitle: h.sectionTitle, text: h.text })),
      }),
    }),

    proposeRevision: tool({
      description:
        "Proponuje zmienioną decyzję, gdy nowe informacje zmieniają ocenę. Kod sprawdza propozycję z regułami twardymi: sprzeczną odrzuca i zwraca powód. Nic nie zapisuje samodzielnie.",
      inputSchema: revisionInput,
      execute: (input) => {
        const base = ctx.baseProposal;
        const proposal: Proposal = {
          decision: input.decision,
          citedRuleIds: input.citedRuleIds,
          knownIssue: input.knownIssue,
          justificationPl: input.justificationPl,
          imageFindingsPl: base?.imageFindingsPl ?? "",
          nextStepsAgent: base?.nextStepsAgent ?? [],
          nextStepsCustomer: base?.nextStepsCustomer ?? [],
          customerQuestions: base?.customerQuestions ?? [],
          conflictNotePl: null,
          injectionSuspected: base?.injectionSuspected ?? false,
        };
        const result = validateRevision(proposal, ctx.ruleResults, ctx.jev, { ...ctx.flags, source: "chat", sequence: ctx.nextSequence });
        if (!result.accepted) {
          return { accepted: false as const, reasonPl: result.reasonPl, hardRuleId: result.hardRuleId };
        }
        ctx.onAccepted(result.finalized);
        return { accepted: true as const, finalized: result.finalized };
      },
    }),
  };
}

export type ChatTools = ReturnType<typeof createChatTools>;
