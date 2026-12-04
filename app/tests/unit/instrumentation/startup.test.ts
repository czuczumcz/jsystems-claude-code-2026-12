import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "@/server/config";
import { register, runStartupChecks, type StartupDeps } from "@/instrumentation";

const baseDir = path.resolve(__dirname, "../../..");

function deps(over: Partial<StartupDeps> = {}) {
  const calls = { logs: [] as string[], locks: [] as { lockPath: string; content: string }[], exitHooks: 0 };
  const d: StartupDeps = {
    loadConfig: (env) => loadConfig(env, baseDir),
    joinPath: (...parts) => path.join(...parts),
    ensureDir: vi.fn(),
    writeLock: (lockPath, content) => void calls.locks.push({ lockPath, content }),
    removeLock: vi.fn(),
    onExit: () => void calls.exitHooks++,
    log: (m) => void calls.logs.push(m),
    pid: 4242,
    ...over,
  };
  return { d, calls };
}

describe("runStartupChecks", () => {
  it("fails fast with a clear message when OPENROUTER_API_KEY is missing", () => {
    const { d, calls } = deps();
    expect(() => runStartupChecks({}, d)).toThrow(/OPENROUTER_API_KEY/);
    expect(() => runStartupChecks({ OPENROUTER_API_KEY: "   " }, d)).toThrow(/\.env/);
    expect(calls.locks).toHaveLength(0);
  });

  it("writes DATA_DIR/.server.lock with the pid, registers removal on exit and logs the model IDs", () => {
    const { d, calls } = deps();
    runStartupChecks({ OPENROUTER_API_KEY: "sk-or-test", LLM_MODEL: "x/llm", AGENT_MODEL: "x/agent", DATA_DIR: "./tmp-data" }, d);
    expect(calls.locks).toHaveLength(1);
    expect(calls.locks[0]!.lockPath).toBe(path.join(baseDir, "tmp-data", ".server.lock"));
    expect(JSON.parse(calls.locks[0]!.content)).toMatchObject({ pid: 4242 });
    expect(calls.exitHooks).toBe(1);
    const log = calls.logs.join("\n");
    expect(log).toContain("x/llm");
    expect(log).toContain("x/agent");
    expect(log).toContain("typesafe/jev-");
    expect(log).not.toContain("sk-or-test");
  });
});

describe("register", () => {
  it("does nothing outside the Node.js runtime", async () => {
    const prev = process.env.NEXT_RUNTIME;
    process.env.NEXT_RUNTIME = "edge";
    try {
      await expect(register()).resolves.toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env.NEXT_RUNTIME;
      else process.env.NEXT_RUNTIME = prev;
    }
  });
});
