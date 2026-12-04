import { describe, expect, it } from "vitest";
import { recordExchange } from "@/server/testing/recorder/recorder";

const KEY = "sk-or-v1-secretsecret";

function fakeFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  }) as typeof fetch;
  return { fn, calls };
}

describe("recordExchange", () => {
  const body = { model: "typesafe/jev-1.13", state: { img: { data_base64: Buffer.from("hi").toString("base64") } } };

  it("sends the real key but stores a sanitized recording", async () => {
    const { fn, calls } = fakeFetch(
      200,
      { model: "typesafe/jev-1.13-20261101", usage: { cost: 0.0042 }, answers: {} },
      { date: "now", "set-cookie": "a=b", "x-ratelimit-remaining": "9" },
    );
    let t = 1000;
    const rec = await recordExchange({
      target: "https://openrouter.ai/api/alpha/decisions",
      service: "OpenRouter Decisions API alpha",
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
      body,
      fetchImpl: fn,
      now: () => new Date("2026-12-04T10:00:00.000Z"),
      clock: () => (t += 250),
    });
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toContain(KEY);
    expect(rec.capturedAt).toBe("2026-12-04T10:00:00.000Z");
    expect(rec.target).toBe("https://openrouter.ai/api/alpha/decisions");
    expect(rec.service).toBe("OpenRouter Decisions API alpha");
    expect(rec.status).toBe(200);
    expect(rec.model).toBe("typesafe/jev-1.13-20261101");
    expect(rec.costUsd).toBe(0.0042);
    expect(rec.latencyMs).toBe(250);
    expect(rec.headers).toEqual({ "content-type": "application/json", "x-ratelimit-remaining": "9" });
    expect(rec.request.method).toBe("POST");
    expect(rec.request.headers).toEqual({ "content-type": "application/json" });
    expect(JSON.stringify(rec)).not.toContain("sk-or-");
    expect(JSON.stringify(rec.request.body)).not.toContain(Buffer.from("hi").toString("base64"));
  });

  it("records error responses and strips credentials from the target URL", async () => {
    const { fn } = fakeFetch(400, { error: { message: `bad ${KEY}` } });
    const rec = await recordExchange({
      target: "https://user:pw@example.test/x?api_key=1",
      service: "s",
      headers: { Authorization: `Bearer ${KEY}` },
      body,
      fetchImpl: fn,
    });
    expect(rec.status).toBe(400);
    expect(rec.target).toBe("https://example.test/x");
    expect(rec.costUsd).toBeNull();
    expect(JSON.stringify(rec)).not.toContain("sk-or-");
  });

  it("keeps non-JSON bodies as text", async () => {
    const fn = (async () => new Response("oops", { status: 529 })) as typeof fetch;
    const rec = await recordExchange({ target: "https://e.test/", service: "s", headers: {}, body: {}, fetchImpl: fn });
    expect(rec.body).toBe("oops");
    expect(rec.status).toBe(529);
  });
});
