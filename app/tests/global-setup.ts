// Vitest globalSetup: builds the seeded lab.db template once, before any test file runs.
// Registered via `test.globalSetup` in vitest.config.mts (orchestrator-owned). Tests also build it lazily.
import { ensureLabTemplate } from "./support/db";

export default function setup(): void {
  ensureLabTemplate();
}
