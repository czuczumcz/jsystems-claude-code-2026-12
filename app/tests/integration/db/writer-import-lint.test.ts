import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { appDir } from "../../../scripts/db-lib.mjs";

const code = 'import { openWriter } from "@/server/db/writer-connection";\nexport const w = openWriter;\n';

async function lint(filePath: string) {
  const eslint = new ESLint({ cwd: appDir });
  const [result] = await eslint.lintText(code, { filePath: path.join(appDir, filePath) });
  return result?.messages.filter((m) => m.ruleId === "no-restricted-imports") ?? [];
}

describe("ESLint: writer connection import restriction (D-003-3)", () => {
  it.each([
    "src/server/ai/tools.ts",
    "src/app/api/cases/route.ts",
    "src/server/db/repositories/order-read-repository.ts",
    "src/server/db/reader-connection.ts",
  ])("is an error in %s", async (file) => {
    const messages = await lint(file);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.severity).toBe(2);
  });

  it.each([
    "src/server/db/repositories/case-repository.ts",
    "src/server/db/repositories/case-repository.test-helpers.ts",
    "src/server/db/repositories/analytics-log-repository.ts",
    "src/server/db/migrate.ts",
    "src/server/db/connections.ts",
  ])("is allowed in %s", async (file) => {
    expect(await lint(file)).toHaveLength(0);
  });
});
