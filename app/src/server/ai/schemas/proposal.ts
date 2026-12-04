import { z } from "zod";
import { ProposalSchema } from "@/shared";

/**
 * Step-local proposal schema (ADR-001 §3.8): `ProposalSchema` with `citedRuleIds` restricted to the rule IDs
 * parsed from the policy files. An unknown ID is schema-invalid, so the step retries instead of storing it.
 */
export function buildProposalSchema(knownRuleIds: Iterable<string>) {
  const ids = [...new Set(knownRuleIds)];
  const [first, ...rest] = ids;
  if (first === undefined) throw new Error("buildProposalSchema: no known policy rule IDs");
  return ProposalSchema.extend({
    citedRuleIds: z.array(z.enum([first, ...rest])).min(1),
  });
}
