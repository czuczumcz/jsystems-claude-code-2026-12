import { generateText, NoObjectGeneratedError, Output, type LanguageModel } from "ai";
import type { CaseForm, ImageAnalysis, InterpretedJev, ProductCard, Proposal, RuleResults } from "@/shared";
import { buildProposalSchema } from "../../schemas/proposal";
import { buildInstructions, buildUserMessage, loadAgentPrompt } from "./prompt";

// Agent proposal step (ADR-001 §3.4, AC-31..AC-37). Returns the raw agent proposal; hard-rule enforcement,
// routing and the first message happen afterwards in code (domain/routing, compose-first-message).

export { buildInstructions, buildUserMessage, loadAgentPrompt, UNTRUSTED_CLOSE, UNTRUSTED_OPEN } from "./prompt";

type GenerateOptions = Parameters<typeof generateText>[0];

export interface ProposeDecisionDeps {
  model: LanguageModel;
  /** Per attempt (`timeouts.agentMs`). */
  timeoutMs: number;
  /** Extra attempts after schema-invalid output (`retries.agentInvalid`). */
  maxInvalidRetries: number;
  /** From `getModel("agent")`: carries the reasoning effort. */
  providerOptions?: GenerateOptions["providerOptions"];
  /** Defaults to `<cwd>/prompts`. */
  promptsDir?: string;
}

/** The slice of `Policies` the step needs (so tests need not load files). */
export interface ProposePolicies {
  ruleIds: ReadonlySet<string>;
  forCaseType(caseType: CaseForm["caseType"]): { markdown: string };
}

export interface ProposeDecisionInput {
  caseInput: CaseForm;
  ruleResults: RuleResults;
  imageAnalysis: ImageAnalysis | null;
  jev: InterpretedJev | null;
  card: ProductCard | null;
  policies: ProposePolicies;
  deps: ProposeDecisionDeps;
}

export interface ProposeDecisionResult {
  proposal: Proposal;
  attempts: number;
  /** Short hash of the prompt file, stored with the step. */
  promptVersion: string;
  usage: { inputTokens: number | undefined; outputTokens: number | undefined; totalTokens: number | undefined };
  /** From `providerMetadata.openrouter.usage` (BYOK: `cost` + upstream cost), when reported. */
  costUsd: number | null;
}

export class ProposalFailedError extends Error {
  readonly code = "PROPOSAL_FAILED";
  readonly reason: "invalid_output" | "timeout" | "error";
  readonly attempts: number;
  // No parameter properties: scripts load this file with Node's strip-only TS support.
  constructor(reason: "invalid_output" | "timeout" | "error", attempts: number, cause?: unknown) {
    super(`Agent proposal failed (${reason}) after ${attempts} attempt(s)`, { cause });
    this.name = "ProposalFailedError";
    this.reason = reason;
    this.attempts = attempts;
  }
}

function costOf(metadata: unknown): number | null {
  const usage = (metadata as { openrouter?: { usage?: { cost?: unknown; costDetails?: { upstreamInferenceCost?: unknown } } } } | undefined)
    ?.openrouter?.usage;
  const direct = typeof usage?.cost === "number" ? usage.cost : 0;
  const upstream = typeof usage?.costDetails?.upstreamInferenceCost === "number" ? usage.costDetails.upstreamInferenceCost : 0;
  return usage ? direct + upstream : null;
}

export async function proposeDecision({
  caseInput,
  ruleResults,
  imageAnalysis,
  jev,
  card,
  policies,
  deps,
}: ProposeDecisionInput): Promise<ProposeDecisionResult> {
  const prompt = await loadAgentPrompt(caseInput.caseType, deps.promptsDir);
  const instructions = buildInstructions(prompt.text, policies.forCaseType(caseInput.caseType));
  const content = buildUserMessage({ caseInput, ruleResults, imageAnalysis, jev, card });
  const schema = buildProposalSchema(policies.ruleIds);
  const maxAttempts = 1 + Math.max(0, deps.maxInvalidRetries);

  for (let attempt = 1; ; attempt++) {
    const signal = AbortSignal.timeout(deps.timeoutMs);
    try {
      const result = await generateText({
        model: deps.model,
        instructions,
        messages: [{ role: "user", content }],
        output: Output.object({ schema }),
        abortSignal: signal,
        maxRetries: 0,
        ...(deps.providerOptions ? { providerOptions: deps.providerOptions } : {}),
      });
      return {
        proposal: result.output as Proposal,
        attempts: attempt,
        promptVersion: prompt.version,
        usage: {
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          totalTokens: result.usage.totalTokens,
        },
        costUsd: costOf(result.finalStep.providerMetadata),
      };
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error)) {
        if (attempt >= maxAttempts) throw new ProposalFailedError("invalid_output", attempt, error);
        continue;
      }
      throw new ProposalFailedError(signal.aborted ? "timeout" : "error", attempt, error);
    }
  }
}
