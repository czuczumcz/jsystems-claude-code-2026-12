import { defineConfig } from "@playwright/test";

const PORT = 3100;

// E2E runs the real stack with real models (ADR-005 §6, D-005-2). On demand only.
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Chrome is installed on the course VM, so no browser download (plan C-04).
    channel: "chrome",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npm run build && npm run start -- --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: { DATA_DIR: "./data-e2e" },
  },
});
