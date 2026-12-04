import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { callJev, JevError, type JevClientConfig } from "@/server/jev";

/**
 * Replays recordings (tests/fixtures/recordings) through callJev with a fake fetch.
 * jev-complaint-ok.json (200) and jev-400-invalid.json (400) are real captures.
 * The 429/529/500 replays are DERIVED from the real 400 exchange (headers and error-body shape kept, status and
 * message changed); they were not captured (see recordings/README.md).
 */
interface Recording {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  request: { body: Record<string, unknown> };
  model: string | null;
}
const load = (name: string): Recording =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "tests/fixtures/recordings", name), "utf8"));

const ok = load("jev-complaint-ok.json");
const bad = load("jev-400-invalid.json");

const config: JevClientConfig = {
  url: "https://example.test/decisions",
  apiKey: "test-key-not-real",
  timeoutMs: 10_000,
  rateLimitRetries: 2,
  backoffMs: [1000, 2000],
};

function derived(status: number, message: string, extraHeaders: Record<string, string> = {}): Recording {
  const body = structuredClone(bad.body) as { error: { message: string; code: number } };
  body.error = { message, code: status };
  const headers = { ...bad.headers };
  delete headers["x-openrouter-error-origin"];
  return { ...bad, status, headers: { ...headers, ...extraHeaders }, body };
}

function replay(recs: Recording[]) {
  let i = 0;
  const sleeps: number[] = [];
  const fetchFn = (async () => {
    const r = recs[i++];
    if (!r) throw new Error("unexpected extra fetch call");
    const headers = { ...r.headers };
    delete headers["content-encoding"];
    delete headers["transfer-encoding"];
    return new Response(JSON.stringify(r.body), { status: r.status, headers });
  }) as unknown as typeof fetch;
  return { calls: () => i, sleeps, deps: { fetch: fetchFn, sleep: async (ms: number) => void sleeps.push(ms), config } };
}

describe("callJev replays", () => {
  it("real 200 recording: answers parsed, snapshot model and BYOK cost", async () => {
    const r = replay([ok]);
    const res = await callJev(ok.request.body as never, r.deps);
    expect(res.model).toBe("typesafe/jev-1.13-20260917");
    expect(res.answers.recommended_decision.type).toBe("choice");
    expect(res.answers.known_issue_match).toEqual({ type: "noul", noul: 0.07 });
    expect(res.costUsd).toBeCloseTo(0.000047376, 9);
    expect(res.responseBody).toEqual(ok.body);
  });

  it("real 400 recording: JEV_HTTP_ERROR, status 400, no retry", async () => {
    const r = replay([bad, ok]);
    let err: unknown;
    try {
      await callJev(bad.request.body as never, r.deps);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(JevError);
    expect((err as JevError).code).toBe("JEV_HTTP_ERROR");
    expect((err as JevError).status).toBe(400);
    expect(r.calls()).toBe(1);
  });

  it("derived 429 then real 200: success after one retry (retry-after honoured)", async () => {
    const r = replay([derived(429, "Rate limit exceeded", { "retry-after": "2" }), ok]);
    const res = await callJev(ok.request.body as never, r.deps);
    expect(res.answers).toBeDefined();
    expect(r.calls()).toBe(2);
    expect(r.sleeps).toEqual([2000]);
  });

  it("derived 529 x3: JEV_HTTP_ERROR 529 after the configured retries", async () => {
    const r = replay([derived(529, "Overloaded"), derived(529, "Overloaded"), derived(529, "Overloaded")]);
    await expect(callJev(ok.request.body as never, r.deps)).rejects.toMatchObject({ code: "JEV_HTTP_ERROR", status: 529 });
    expect(r.calls()).toBe(3);
  });

  it("derived 500 then real 200: exactly one retry", async () => {
    const r = replay([derived(500, "Internal error"), ok]);
    await callJev(ok.request.body as never, r.deps);
    expect(r.calls()).toBe(2);
  });
});

describe("request body (TAC-002-02)", () => {
  it("the recorded real request has no date strings and no day/month count keys", () => {
    const text = JSON.stringify(ok.request.body);
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(text).not.toMatch(/"[a-z_]*(days|months)[a-z_]*"\s*:/i);
  });

  it("the body sent through callJev is the request unchanged", async () => {
    let sent = "";
    const fetchFn = (async (_u: string, init: RequestInit) => {
      sent = init.body as string;
      return new Response(JSON.stringify(ok.body), { status: 200 });
    }) as unknown as typeof fetch;
    await callJev(ok.request.body as never, { fetch: fetchFn, sleep: async () => {}, config });
    expect(sent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(JSON.parse(sent)).toEqual(ok.request.body);
  });
});
