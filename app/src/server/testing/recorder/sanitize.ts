import { createHash } from "node:crypto";

/**
 * Pure sanitizer for recorded HTTP exchanges (ADR-005 §4, TAC-005-04).
 * Never mutates its input. Output never contains `sk-or-` strings, auth headers or raw image bytes.
 */

export const REDACTED = "[REDACTED]";
const KEY_RE = /sk-or-[A-Za-z0-9_-]+/g;
const KEY_TEST = /sk-or-/;
const DATA_URL_RE = /^data:[^;,]*;base64,([A-Za-z0-9+/=\s]*)$/;
const ALWAYS_DROP_REQUEST_HEADERS = new Set(["authorization", "proxy-authorization", "x-api-key", "cookie"]);

export interface ByteDigest {
  sha256: string;
  bytes: number;
}

function digest(buf: Uint8Array): ByteDigest {
  return { sha256: createHash("sha256").update(buf).digest("hex"), bytes: buf.byteLength };
}

function digestBase64(b64: string): ByteDigest {
  return digest(Buffer.from(b64, "base64"));
}

type HeaderInput = Record<string, string | string[] | undefined> | Headers;

/** Lowercases names; drops auth headers, anything carrying a key, and the names in `drop`. */
export function sanitizeHeaders(headers: HeaderInput, opts: { drop?: readonly string[] } = {}): Record<string, string> {
  const drop = new Set([...ALWAYS_DROP_REQUEST_HEADERS, ...(opts.drop ?? []).map((h) => h.toLowerCase())]);
  const entries: [string, string | string[] | undefined][] =
    headers instanceof Headers ? [...headers.entries()] : Object.entries(headers);
  const out: Record<string, string> = {};
  for (const [name, raw] of entries) {
    const lower = name.toLowerCase();
    if (drop.has(lower) || raw === undefined) continue;
    const value = Array.isArray(raw) ? raw.join(", ") : raw;
    if (KEY_TEST.test(value)) continue;
    out[lower] = value;
  }
  return out;
}

/** Deep-copies `value`, redacting keys and replacing image bytes with `{ sha256, bytes }`. */
export function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") {
    const m = DATA_URL_RE.exec(value);
    if (m) return digestBase64(m[1]!.replace(/\s/g, ""));
    return value.replace(KEY_RE, REDACTED);
  }
  if (value instanceof Uint8Array) return digest(value); // includes Buffer
  if (value instanceof ArrayBuffer) return digest(new Uint8Array(value));
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k.replace(KEY_RE, REDACTED)] =
        k === "data_base64" && typeof v === "string" ? digestBase64(v) : sanitizeValue(v);
    }
    return out;
  }
  return value;
}

/** Strips credentials, query and fragment from a URL. */
export function sanitizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.username = "";
    u.password = "";
    u.search = "";
    u.hash = "";
    return u.toString().replace(KEY_RE, REDACTED);
  } catch {
    return raw.replace(KEY_RE, REDACTED);
  }
}
