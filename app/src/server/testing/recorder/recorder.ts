import { sanitizeHeaders, sanitizeUrl, sanitizeValue } from "./sanitize";

/** One recorded real HTTP exchange (ADR-005 §4). */
export interface Recording {
  capturedAt: string;
  target: string;
  service: string;
  serviceVersion: string | null;
  model: string | null;
  request: { method: string; url: string; headers: Record<string, string>; body: unknown };
  status: number;
  headers: Record<string, string>;
  body: unknown;
  latencyMs: number;
  costUsd: number | null;
}

export interface RecordExchangeInput {
  target: string;
  service: string;
  serviceVersion?: string | null;
  method?: string;
  /** Real headers, including Authorization. Sent as-is, stored sanitized. */
  headers: Record<string, string>;
  body: unknown;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** Monotonic ms clock, injectable for tests. */
  clock?: () => number;
}

const RESPONSE_HEADERS_DROPPED = ["date", "set-cookie"] as const;

function pick<T>(v: unknown, key: string): T | undefined {
  return v !== null && typeof v === "object" ? ((v as Record<string, unknown>)[key] as T | undefined) : undefined;
}

export async function recordExchange(input: RecordExchangeInput): Promise<Recording> {
  const doFetch = input.fetchImpl ?? fetch;
  const method = input.method ?? "POST";
  const clock = input.clock ?? (() => performance.now());
  const now = input.now ?? (() => new Date());

  const capturedAt = now().toISOString();
  const started = clock();
  const res = await doFetch(input.target, { method, headers: input.headers, body: JSON.stringify(input.body) });
  const text = await res.text();
  const latencyMs = Math.round(clock() - started);

  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* keep text */
  }

  const cost = pick<unknown>(pick(parsed, "usage"), "cost");
  const model = pick<unknown>(parsed, "model");
  const url = sanitizeUrl(input.target);
  return {
    capturedAt,
    target: url,
    service: input.service,
    serviceVersion: input.serviceVersion ?? null,
    model: typeof model === "string" ? model : null,
    request: { method, url, headers: sanitizeHeaders(input.headers), body: sanitizeValue(input.body) },
    status: res.status,
    headers: sanitizeHeaders(res.headers, { drop: RESPONSE_HEADERS_DROPPED }),
    body: sanitizeValue(parsed),
    latencyMs,
    costUsd: typeof cost === "number" ? cost : null,
  };
}
