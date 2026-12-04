import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = fileURLToPath(new URL("./src", import.meta.url));
const serverOnlyStub = fileURLToPath(new URL("./tests/support/server-only-stub.ts", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": src,
      // `server-only` throws outside the react-server condition; tests run plain Node.
      "server-only": serverOnlyStub,
    },
  },
  test: {
    passWithNoTests: true,
    globalSetup: ["./tests/global-setup.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["tests/unit/**/*.test.ts"],
          exclude: ["tests/unit/components/**"],
        },
      },
      {
        extends: true,
        test: {
          name: "components",
          environment: "jsdom",
          include: ["tests/unit/components/**/*.test.{ts,tsx}"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          // SQLite temp files: one file at a time (ADR-005 §3).
          fileParallelism: false,
          testTimeout: 30_000,
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["src/server/**", "src/shared/**"],
      thresholds: {
        "src/server/**": { lines: 80 },
        // TAC-04 / TAC-002-01: hard rules are the safety net.
        "src/server/domain/**": { branches: 100 },
      },
    },
  },
});
