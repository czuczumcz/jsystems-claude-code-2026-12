// Node.js-runtime part of the startup hook (see src/instrumentation.ts).
import { runStartupChecks } from "./instrumentation";

export async function registerNode(): Promise<void> {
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
