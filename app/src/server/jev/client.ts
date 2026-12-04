import "server-only";
import { JevAnswersSchema, type JevAnswers } from "@/shared";
import { getConfig } from "../config";
import type { JevRequest } from "./request";

/**
 * Jev Decisions API client (ADR-002 §3.8, D-002-1): plain `fetch`, no SDK.
 *
 * Contract: `callJev` resolves with a `JevResult` or rejects with a `JevError` carrying a typed `code`:
 *  - `JEV_INVALID_SHAPE`  2xx but `answers` missing/invalid or body not JSON (AC-26); never retried.
 *  - `JEV_HTTP_ERROR`     non-2xx after the retry policy; `status` is the last status.
 *  - `JEV_TIMEOUT`        the per-attempt timeout fired on every attempt.
 *  - `JEV_NETWORK_ERROR`  fetch itself failed (DNS, reset) on every attempt.
 *  - `JEV_NO_API_KEY`     no key configured; no request is made.
 * The error always carries `requestBody` and (when there was one) `responseBody`, so the pipeline can store
 * them in `case_steps` even for failed calls. The API key is only placed in the Authorization header.
 *
 * Retry policy: 429 and 529 -> up to `rateLimitRetries` retries, waiting `retry-after` (seconds or HTTP date,
 * capped at 30 s) or else `backoffMs[attempt]`; other 4xx -> no retry; 5xx, timeouts and network errors -> exactly
 * one retry.
 */

export type JevErrorCode = "JEV_INVALID_SHAPE" | "JEV_HTTP_ERROR" | "JEV_TIMEOUT" | "JEV_NETWORK_ERROR" | "JEV_NO_API_KEY";

export class JevError extends Error {
  constructor(
    readonly code: JevErrorCode,
    message: string,
    readonly details: {
      status?: number;
      attempts: number;
      latencyMs: number;
      requestBody: unknown;
      responseBody?: unknown;
    },
  ) {
    super(message);
    this.name = "JevError";
  }
  get status(): number | undefined {
    return this.details.status;
  }
  get attempts(): number {
    return this.details.attempts;
  }
  get latencyMs(): number {
    return this.details.latencyMs;
  }
  get requestBody(): unknown {
    return this.details.requestBody;
  }
  get responseBody(): unknown {
    return this.details.responseBody;
  }
}

export interface JevClientConfig {
  url: string;
  apiKey: string | undefined;
  timeoutMs: number;
  /** Retries for 429/529 (not counting the first call). */
  rateLimitRetries: number;
  /** Backoff per rate-limit retry when `retry-after` is absent; the last value repeats. */
  backoffMs: number[];
}

export interface JevClientDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Epoch milliseconds. */
  now?: () => number;
  config?: JevClientConfig;
}

export interface JevResult {
  answers: JevAnswers;
  /** Returned dated snapshot, e.g. `typesafe/jev-1.13-20260917`. */
  model: string;
  costUsd: number;
  latencyMs: number;
  requestBody: unknown;
  responseBody: unknown;
}

const MAX_RETRY_AFTER_MS = 30_000;

export function jevClientConfigFromApp(): JevClientConfig {
  const c = getConfig();
  return {
    url: c.jevDecisionsUrl,
    apiKey: c.openRouterApiKey,
    timeoutMs: c.decision.timeouts.jevMs,
    rateLimitRetries: c.decision.retries.jevRateLimited,
    backoffMs: c.decision.retries.jevBackoffMs,
  };
}

function parseRetryAfter(value: string | null, now: number): number | null {
  if (value === null || value.trim() === "") return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.min(Math.round(Number(v) * 1000), MAX_RETRY_AFTER_MS);
  const date = Date.parse(v);
  if (Number.isNaN(date)) return null;
  return Math.min(Math.max(date - now, 0), MAX_RETRY_AFTER_MS);
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === "object" ? (v as Record<string, unknown>) : undefined;
}

function costOf(body: unknown): number {
  const usage = asRecord(asRecord(body)?.usage);
  if (!usage) return 0;
  if (usage.is_byok === true) {
    const upstream = asRecord(usage.cost_details)?.upstream_inference_cost;
    return typeof upstream === "number" ? upstream : 0;
  }
  return typeof usage.cost === "number" ? usage.cost : 0;
}

const isTimeout = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");

export async function callJev(request: JevRequest, deps: JevClientDeps = {}): Promise<JevResult> {
  const config = deps.config ?? jevClientConfigFromApp();
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Date.now());
  const started = now();
  const fail = (code: JevErrorCode, message: string, attempts: number, status?: number, responseBody?: unknown) =>
    new JevError(code, message, { status, attempts, latencyMs: now() - started, requestBody: request, responseBody });

  if (!config.apiKey) throw fail("JEV_NO_API_KEY", "OPENROUTER_API_KEY is not configured", 0);

  const body = JSON.stringify(request);
  let attempts = 0;
  let rateLimitRetries = 0;
  let otherRetries = 0;

  for (;;) {
    attempts += 1;
    let res: Response;
    try {
      res = await doFetch(config.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (e) {
      const timeout = isTimeout(e);
      if (otherRetries < 1) {
        otherRetries += 1;
        continue;
      }
      throw timeout
        ? fail("JEV_TIMEOUT", `Jev call timed out after ${config.timeoutMs} ms`, attempts)
        : fail("JEV_NETWORK_ERROR", "Jev call failed before a response arrived", attempts);
    }

    const text = await res.text();
    let parsed: unknown = text;
    let json = true;
    try {
      parsed = JSON.parse(text);
    } catch {
      json = false;
    }

    if (res.ok) {
      const answers = json ? asRecord(parsed)?.answers : undefined;
      const check = JevAnswersSchema.safeParse(answers);
      if (!check.success) {
        throw fail(
          "JEV_INVALID_SHAPE",
          `Jev answers are missing or invalid: ${check.error.issues[0]?.path.join(".") || "answers"}`,
          attempts,
          res.status,
          parsed,
        );
      }
      const model = asRecord(parsed)?.model;
      return {
        answers: check.data,
        model: typeof model === "string" ? model : request.model,
        costUsd: costOf(parsed),
        latencyMs: now() - started,
        requestBody: request,
        responseBody: parsed,
      };
    }

    const status = res.status;
    if (status === 429 || status === 529) {
      if (rateLimitRetries < config.rateLimitRetries) {
        const waitMs =
          parseRetryAfter(res.headers.get("retry-after"), now()) ??
          config.backoffMs[Math.min(rateLimitRetries, config.backoffMs.length - 1)] ??
          0;
        rateLimitRetries += 1;
        await sleep(waitMs);
        continue;
      }
    } else if (status >= 500 && otherRetries < 1) {
      otherRetries += 1;
      await sleep(config.backoffMs[0] ?? 0);
      continue;
    }
    throw fail("JEV_HTTP_ERROR", `Jev returned HTTP ${status}`, attempts, status, parsed);
  }
}
