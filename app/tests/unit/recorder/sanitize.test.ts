import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sanitizeHeaders, sanitizeValue } from "@/server/testing/recorder/sanitize";

const KEY = "sk-or-v1-abcDEF123_456-xyz";
const sha = (b: Buffer | Uint8Array) => createHash("sha256").update(b).digest("hex");

describe("sanitizeHeaders", () => {
  it("drops authorization and headers carrying the key", () => {
    const out = sanitizeHeaders({ Authorization: `Bearer ${KEY}`, "X-Custom": `token ${KEY}`, "content-type": "application/json" });
    expect(out).toEqual({ "content-type": "application/json" });
    expect(JSON.stringify(out)).not.toContain("sk-or-");
  });

  it("drops date and set-cookie when asked, lowercases names", () => {
    const out = sanitizeHeaders({ Date: "x", "Set-Cookie": "a=b", "Retry-After": "3" }, { drop: ["date", "set-cookie"] });
    expect(out).toEqual({ "retry-after": "3" });
  });

  it("accepts a Headers instance", () => {
    const h = new Headers({ authorization: `Bearer ${KEY}`, "x-a": "1" });
    expect(sanitizeHeaders(h)).toEqual({ "x-a": "1" });
  });
});

describe("sanitizeValue", () => {
  it("replaces sk-or strings anywhere, including inside longer text and keys-in-arrays", () => {
    const out = sanitizeValue({ a: `use ${KEY} now`, b: [KEY, { c: KEY }] });
    expect(out).toEqual({ a: "use [REDACTED] now", b: ["[REDACTED]", { c: "[REDACTED]" }] });
    expect(JSON.stringify(out)).not.toContain("sk-or-");
  });

  it("replaces data_base64 with sha256 and byte count", () => {
    const bytes = Buffer.from("fake-image-bytes");
    const out = sanitizeValue({ asset: { name: "x", data_base64: bytes.toString("base64") } }) as { asset: Record<string, unknown> };
    expect(out.asset.data_base64).toEqual({ sha256: sha(bytes), bytes: bytes.length });
    expect(out.asset.name).toBe("x");
  });

  it("replaces data URLs with sha256 and byte count", () => {
    const bytes = Buffer.from([1, 2, 3, 4, 5]);
    const out = sanitizeValue({ url: `data:image/png;base64,${bytes.toString("base64")}` });
    expect(out).toEqual({ url: { sha256: sha(bytes), bytes: 5 } });
  });

  it("replaces Buffer and Uint8Array values", () => {
    const b = Buffer.from("abc");
    const u = new Uint8Array([9, 8, 7]);
    const out = sanitizeValue({ b, u });
    expect(out).toEqual({ b: { sha256: sha(b), bytes: 3 }, u: { sha256: sha(u), bytes: 3 } });
  });

  it("leaves ordinary values untouched and does not mutate input", () => {
    const input = { n: 1, s: "Zażółć", t: true, z: null, arr: [1, "a"] };
    const copy = structuredClone(input);
    expect(sanitizeValue(input)).toEqual(copy);
    expect(input).toEqual(copy);
  });
});
