// Next.js startup hook (called once per server instance, before requests are served).
// ADR-001 §3.2: log the model IDs and fail fast on a missing OPENROUTER_API_KEY.
// ADR-003 §3.3: write DATA_DIR/.server.lock so `npm run db:seed` / `db:reset` refuse while the server runs.
// Node-only APIs are imported dynamically inside `register` so the Edge bundle never sees them.
import type { AppConfig } from "@/server/config";

type Env = Record<string, string | undefined>;

export interface StartupDeps {
  loadConfig: (env: Env) => AppConfig;
  joinPath: (...parts: string[]) => string;
  ensureDir: (dir: string) => void;
  writeLock: (lockPath: string, content: string) => void;
  removeLock: (lockPath: string) => void;
  /** Registers `cb` to run when the process exits or is terminated. */
  onExit: (cb: () => void) => void;
  log: (message: string) => void;
  pid: number;
}

export const LOCK_FILE_NAME = ".server.lock";

/** Testable startup logic. Throws when the API key is missing; otherwise takes the data-dir lock and logs the models. */
export function runStartupChecks(env: Env, deps: StartupDeps): AppConfig {
  const config = deps.loadConfig(env);
  if (!config.openRouterApiKey) {
    throw new Error(
      "OPENROUTER_API_KEY is not set. Copy app/.env.example to app/.env and set OPENROUTER_API_KEY (server-only), then restart.",
    );
  }

  const lockPath = deps.joinPath(config.dataDir, LOCK_FILE_NAME);
  deps.ensureDir(config.dataDir);
  deps.writeLock(lockPath, JSON.stringify({ pid: deps.pid, startedAt: new Date().toISOString() }));
  deps.onExit(() => deps.removeLock(lockPath));

  const m = config.models;
  deps.log(
    `[startup] models: vision=${m.vision} agent=${m.agent} analytics=${m.analytics} jev=${config.jevModel}; data dir: ${config.dataDir}`,
  );
  return config;
}

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // `next build` collects page data without serving requests: no lock, no key needed.
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const [{ mkdirSync, writeFileSync, rmSync }, path, { loadConfig }] = await Promise.all([
    import("node:fs"),
    import("node:path"),
    import("@/server/config"),
  ]);
  runStartupChecks(process.env, {
    loadConfig: (env) => loadConfig(env),
    joinPath: (...parts) => path.join(...parts),
    ensureDir: (dir) => void mkdirSync(dir, { recursive: true }),
    writeLock: (lockPath, content) => writeFileSync(lockPath, content),
    removeLock: (lockPath) => rmSync(lockPath, { force: true }),
    onExit: (cb) => {
      process.once("exit", cb);
      for (const signal of ["SIGINT", "SIGTERM"] as const) {
        process.once(signal, () => {
          cb();
          // keep the default behavior when nobody else handles the signal
          if (process.listenerCount(signal) === 0) process.exit(0);
        });
      }
    },
    log: (message) => console.log(message),
    pid: process.pid,
  });
}
