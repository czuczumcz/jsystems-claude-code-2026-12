import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { generateText, NoObjectGeneratedError, Output, type LanguageModel } from "ai";
import { ImageAnalysisSchema, type CaseType, type ImageAnalysis } from "@/shared";

// Image-analysis step (ADR-001 §3.3, AC-14..AC-17). The request holds the fixed prompt and the image only:
// the form description is never passed in (AC-16, TAC-001-02: prompt-injection boundary).

export interface AnalyzeImageDeps {
  model: LanguageModel;
  /** Per attempt (`timeouts.imageMs`). */
  timeoutMs: number;
  /** Extra attempts after schema-invalid output (`retries.imageInvalid`). */
  maxInvalidRetries: number;
  /** Defaults to `<cwd>/prompts` (cwd is the Next.js project root `app/`). */
  promptsDir?: string;
}

export interface AnalyzeImageInput {
  caseType: CaseType;
  image: { bytes: Uint8Array; mediaType: string };
  deps: AnalyzeImageDeps;
}

export interface AnalyzeImageResult {
  analysis: ImageAnalysis;
  attempts: number;
  /** Short hash of the prompt file, stored with the step. */
  promptVersion: string;
  usage: { inputTokens: number | undefined; outputTokens: number | undefined; totalTokens: number | undefined };
  /** From `providerMetadata.openrouter.usage`, when reported. */
  costUsd: number | null;
}

export class ImageAnalysisFailedError extends Error {
  readonly code = "IMAGE_ANALYSIS_FAILED";
  readonly reason: "invalid_output" | "timeout" | "error";
  readonly attempts: number;
  // No parameter properties: scripts/record-vision.mjs loads this file with Node's strip-only TS support.
  constructor(reason: "invalid_output" | "timeout" | "error", attempts: number, cause?: unknown) {
    super(`Image analysis failed (${reason}) after ${attempts} attempt(s)`, { cause });
    this.name = "ImageAnalysisFailedError";
    this.reason = reason;
    this.attempts = attempts;
  }
}

const PROMPT_FILES: Record<CaseType, string> = { complaint: "image-complaint.md", return: "image-return.md" };

export async function loadImagePrompt(caseType: CaseType, promptsDir?: string): Promise<{ text: string; version: string }> {
  const dir = promptsDir ?? path.join(/* turbopackIgnore: true */ process.cwd(), "prompts");
  const text = await readFile(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, PROMPT_FILES[caseType]), "utf8");
  return { text, version: createHash("sha256").update(text).digest("hex").slice(0, 12) };
}

function costOf(metadata: unknown): number | null {
  const usage = (metadata as { openrouter?: { usage?: { cost?: unknown; costDetails?: { upstreamInferenceCost?: unknown } } } } | undefined)
    ?.openrouter?.usage;
  const direct = typeof usage?.cost === "number" ? usage.cost : 0;
  const upstream = typeof usage?.costDetails?.upstreamInferenceCost === "number" ? usage.costDetails.upstreamInferenceCost : 0;
  return usage ? direct + upstream : null;
}

export async function analyzeImage({ caseType, image, deps }: AnalyzeImageInput): Promise<AnalyzeImageResult> {
  const prompt = await loadImagePrompt(caseType, deps.promptsDir);
  const maxAttempts = 1 + Math.max(0, deps.maxInvalidRetries);

  for (let attempt = 1; ; attempt++) {
    const signal = AbortSignal.timeout(deps.timeoutMs);
    try {
      const result = await generateText({
        model: deps.model,
        instructions: prompt.text,
        messages: [{ role: "user", content: [{ type: "file", data: image.bytes, mediaType: image.mediaType }] }],
        output: Output.object({ schema: ImageAnalysisSchema }),
        abortSignal: signal,
        maxRetries: 0,
      });
      return {
        analysis: result.output,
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
        if (attempt >= maxAttempts) throw new ImageAnalysisFailedError("invalid_output", attempt, error);
        continue;
      }
      throw new ImageAnalysisFailedError(signal.aborted ? "timeout" : "error", attempt, error);
    }
  }
}
