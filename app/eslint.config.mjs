import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
  ]),
  // D-003-3: only the repositories and the migration runner may import the writer connection.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/server/db/repositories/case-repository*",
      "src/server/db/repositories/analytics-log*",
      "src/server/db/migrate*",
      "src/server/db/connections.ts",
      "src/server/db/writer-connection.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/writer-connection", "**/writer-connection.ts"],
              message: "Only CaseRepository, AnalyticsLogRepository and the migration runner may import the writer connection (ADR-003 D-003-3). Read through the reader.",
            },
          ],
        },
      ],
    },
  },
]);

export default eslintConfig;
