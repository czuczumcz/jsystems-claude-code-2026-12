import { describe, expect, it } from "vitest";
import { callJev, JevError, type JevClientConfig } from "@/server/jev";
import { JevAnswersSchema } from "@/shared";

const answers = {
  known_issue_match: { type: "noul", noul: 0.07 },
  user_caused_damage: { type: "noul", noul: 0.09 },
  recommended_decision: {
    type: "choice",
    choice: "accept",
    probabilities: { reject: 0.31, partial_refund: 0.02, accept: 0.67 },
    confidence: 0.5,
  },
  next_step: {
    type: "choice",
    choice: "send_to_human",
    probabilities: { send_to_human: 0.57, ask_customer: 0.09, decide_automatically: 0.34 },
    confidence: 0.35,
  },
};
const okBody = (over: Record<string, unknown> = {}) => ({
  model: "typesafe/jev-1.13-20260917",
  answers,
  usage: { input_tokens: 10, output_tokens: 5, cost: 0.001 },
  ...over,
});

const config: JevClientConfig = {
  url: "https://example.test/decisions",
  apiKey: "test-key-not-real",
  timeoutMs: 10_000,
  rateLimitRetries: 2,
  backoffMs: [1000, 2000],
};
const request = { model: "typesafe/jev-1.13", state: { case_type: "complaint" }, questions: {} } as never;

type Step = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

function harness(steps: Step[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const sleeps: number[] = [];
  let clock = 0;
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const step = steps[calls.length - 1];
    if (!step) throw new Error("unexpected extra fetch call");
    if (step instanceof Error) throw step;
    return new Response(JSON.stringify(step.body ?? {}), { status: step.status, headers: step.headers });
  }) as unknown as typeof fetch;
  return {
    calls,
    sleeps,
    deps: {
      fetch: fetchFn,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
      config,
    },
  };
}
const timeoutError = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");

async function failure(p: Promise<unknown>): Promise<JevError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(JevError);
    return e as JevError;
  }
  throw new Error("expected callJev to reject");
}

describe("callJev request", () => {
  it("POSTs JSON with bearer auth to the configured URL and returns parsed answers", async () => {
    const h = harness([{ status: 200, body: okBody() }]);
    const res = await callJev(request, h.deps);
    expect(h.calls).toHaveLength(1);
    const call = h.calls[0];
    if (!call) throw new Error("no call");
    expect(call.url).toBe(config.url);
    expect(call.init.method).toBe("POST");
    const headers = call.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-key-not-real");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(call.init.body as string)).toEqual(request);
    expect(res.answers.recommended_decision).toMatchObject({ type: "choice", choice: "accept" });
    expect(res.model).toBe("typesafe/jev-1.13-20260917");
    expect(res.costUsd).toBe(0.001);
    expect(res.requestBody).toEqual(request);
    expect(res.responseBody).toEqual(okBody());
  });

  it("reports latency measured by the injected clock, including backoff sleeps", async () => {
    const h = harness([{ status: 429, body: {} }, { status: 200, body: okBody() }]);
    const res = await callJev(request, h.deps);
    expect(res.latencyMs).toBe(1000);
  });

  it("fails with JEV_NO_API_KEY without calling fetch when the key is missing", async () => {
    const h = harness([]);
    const err = await failure(callJev(request, { ...h.deps, config: { ...config, apiKey: undefined } }));
    expect(err.code).toBe("JEV_NO_API_KEY");
    expect(h.calls).toHaveLength(0);
  });
});

describe("callJev retry policy (ADR-002 §3.8)", () => {
  it("429 without retry-after: backs off with the configured delays then succeeds", async () => {
    const h = harness([{ status: 429 }, { status: 429 }, { status: 200, body: okBody() }]);
    const res = await callJev(request, h.deps);
    expect(res.answers).toBeDefined();
    expect(h.calls).toHaveLength(3);
    expect(h.sleeps).toEqual([1000, 2000]);
  });

  it("429 with retry-after in seconds: waits exactly that long", async () => {
    const h = harness([{ status: 429, headers: { "retry-after": "3" } }, { status: 200, body: okBody() }]);
    await callJev(request, h.deps);
    expect(h.sleeps).toEqual([3000]);
  });

  it("429 with retry-after as an HTTP date: waits until that date", async () => {
    const now = Date.UTC(2026, 11, 4, 12, 0, 0);
    const h = harness([
      { status: 429, headers: { "retry-after": new Date(now + 4000).toUTCString() } },
      { status: 200, body: okBody() },
    ]);
    await callJev(request, { ...h.deps, now: () => now });
    expect(h.sleeps).toEqual([4000]);
  });

  it("caps an excessive retry-after at 30 s", async () => {
    const h = harness([{ status: 429, headers: { "retry-after": "3600" } }, { status: 200, body: okBody() }]);
    await callJev(request, h.deps);
    expect(h.sleeps).toEqual([30_000]);
  });

  it("529 is retried like 429", async () => {
    const h = harness([{ status: 529 }, { status: 200, body: okBody() }]);
    await callJev(request, h.deps);
    expect(h.calls).toHaveLength(2);
    expect(h.sleeps).toEqual([1000]);
  });

  it("529 beyond the configured retries fails with JEV_HTTP_ERROR and status 529 after 3 calls", async () => {
    const h = harness([{ status: 529 }, { status: 529 }, { status: 529 }]);
    const err = await failure(callJev(request, h.deps));
    expect(err.code).toBe("JEV_HTTP_ERROR");
    expect(err.status).toBe(529);
    expect(err.attempts).toBe(3);
    expect(h.calls).toHaveLength(3);
  });

  it("400 is not retried and carries the response body", async () => {
    const body = { error: { message: "bad", code: 400 } };
    const h = harness([{ status: 400, body }]);
    const err = await failure(callJev(request, h.deps));
    expect(err.code).toBe("JEV_HTTP_ERROR");
    expect(err.status).toBe(400);
    expect(err.attempts).toBe(1);
    expect(err.responseBody).toEqual(body);
    expect(err.requestBody).toEqual(request);
    expect(h.calls).toHaveLength(1);
    expect(h.sleeps).toEqual([]);
  });

  it("401 and 404 are not retried either", async () => {
    for (const status of [401, 404]) {
      const h = harness([{ status }]);
      const err = await failure(callJev(request, h.deps));
      expect(err.status).toBe(status);
      expect(h.calls).toHaveLength(1);
    }
  });

  it("500 gets exactly one retry (success)", async () => {
    const h = harness([{ status: 500 }, { status: 200, body: okBody() }]);
    await callJev(request, h.deps);
    expect(h.calls).toHaveLength(2);
  });

  it("500 twice fails after exactly two calls", async () => {
    const h = harness([{ status: 500 }, { status: 502 }, { status: 200, body: okBody() }]);
    const err = await failure(callJev(request, h.deps));
    expect(err.code).toBe("JEV_HTTP_ERROR");
    expect(err.status).toBe(502);
    expect(h.calls).toHaveLength(2);
  });

  it("timeout gets one retry, then JEV_TIMEOUT", async () => {
    const h = harness([timeoutError(), timeoutError(), { status: 200, body: okBody() }]);
    const err = await failure(callJev(request, h.deps));
    expect(err.code).toBe("JEV_TIMEOUT");
    expect(h.calls).toHaveLength(2);
  });

  it("timeout then success returns the answers", async () => {
    const h = harness([timeoutError(), { status: 200, body: okBody() }]);
    const res = await callJev(request, h.deps);
    expect(res.answers).toBeDefined();
  });

  it("really aborts a hanging fetch after timeoutMs", async () => {
    const hanging = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })) as unknown as typeof fetch;
    const err = await failure(
      callJev(request, { fetch: hanging, sleep: async () => {}, config: { ...config, timeoutMs: 20 } }),
    );
    expect(err.code).toBe("JEV_TIMEOUT");
    expect(err.attempts).toBe(2);
  });

  it("a network error is retried once, then JEV_NETWORK_ERROR", async () => {
    const h = harness([new TypeError("fetch failed"), new TypeError("fetch failed")]);
    const err = await failure(callJev(request, h.deps));
    expect(err.code).toBe("JEV_NETWORK_ERROR");
    expect(h.calls).toHaveLength(2);
  });
});

describe("callJev cost", () => {
  it("uses usage.cost for a non-BYOK call", async () => {
    const h = harness([{ status: 200, body: okBody({ usage: { cost: 0.002, is_byok: false } }) }]);
    expect((await callJev(request, h.deps)).costUsd).toBe(0.002);
  });

  it("uses upstream_inference_cost when usage.is_byok is true", async () => {
    const usage = { cost: 0, is_byok: true, cost_details: { upstream_inference_cost: 0.000047376 } };
    const h = harness([{ status: 200, body: okBody({ usage }) }]);
    expect((await callJev(request, h.deps)).costUsd).toBe(0.000047376);
  });

  it("is 0 when usage is absent", async () => {
    const h = harness([{ status: 200, body: okBody({ usage: undefined }) }]);
    expect((await callJev(request, h.deps)).costUsd).toBe(0);
  });
});

describe("callJev answer validation", () => {
  it("missing answers key -> JEV_INVALID_SHAPE, no retry", async () => {
    const h = harness([{ status: 200, body: { model: "m", usage: {} } }]);
    const err = await failure(callJev(request, h.deps));
    expect(err.code).toBe("JEV_INVALID_SHAPE");
    expect(h.calls).toHaveLength(1);
    expect(err.responseBody).toEqual({ model: "m", usage: {} });
  });

  it("one question missing -> JEV_INVALID_SHAPE", async () => {
    const rest = { ...answers } as Partial<typeof answers>;
    delete rest.next_step;
    const h = harness([{ status: 200, body: okBody({ answers: rest }) }]);
    expect((await failure(callJev(request, h.deps))).code).toBe("JEV_INVALID_SHAPE");
  });

  it("probability 1.2 -> JEV_INVALID_SHAPE", async () => {
    const bad = { ...answers, known_issue_match: { type: "noul", noul: 1.2 } };
    const h = harness([{ status: 200, body: okBody({ answers: bad }) }]);
    expect((await failure(callJev(request, h.deps))).code).toBe("JEV_INVALID_SHAPE");
  });

  it("a non-JSON 200 body -> JEV_INVALID_SHAPE", async () => {
    const fetchFn = (async () => new Response("<html>oops</html>", { status: 200 })) as unknown as typeof fetch;
    const err = await failure(callJev(request, { fetch: fetchFn, sleep: async () => {}, config }));
    expect(err.code).toBe("JEV_INVALID_SHAPE");
  });

  it("a refusal for one question passes validation and is kept", async () => {
    const withRefusal = { ...answers, user_caused_damage: { type: "refusal" } };
    expect(JevAnswersSchema.safeParse(withRefusal).success).toBe(true);
    const h = harness([{ status: 200, body: okBody({ answers: withRefusal }) }]);
    const res = await callJev(request, h.deps);
    expect(res.answers.user_caused_damage).toEqual({ type: "refusal" });
  });
});

describe("callJev secrets", () => {
  it("never puts the API key into an error", async () => {
    const h = harness([{ status: 400, body: { error: { message: "bad" } } }]);
    const err = await failure(callJev(request, h.deps));
    expect(JSON.stringify({ m: err.message, r: err.requestBody, b: err.responseBody })).not.toContain("test-key-not-real");
  });
});
