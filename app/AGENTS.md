<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Project rules (Decision Copilot)

- **Commands** (PowerShell, from `app/`): `npm run dev` · `npm run build` · `npm run start` · `npm run lint` · `npm run typecheck` · `npm run test` (Vitest projects `unit`, `components`, `integration`) · `npm run test:e2e` (real models, on demand) · `npm run db:setup` · `npm run db:explain` · `npm run record -- <fixture>` · `npm run eval` · `npm run eval:tune`.
- **Scoped checks while others work in this checkout:** `npx vitest run <your test paths> --coverage.enabled=false`, `npx tsc --noEmit`, `npx eslint <your paths>`. Do not run `build`/`dev`/`start` inside a parallel window.
- **AI SDK 7 naming:** follow the table in `docs/ADR/001-ai-llm-integration.md` §3.1 (`instructions`, `isStepCount`, `onEnd`, `Output.object`, tool `inputSchema`, `createUIMessageStreamResponse`). Never use v5/v6 names. Check Context7 `/vercel/ai` before using an API.
- **Database writes:** only `CaseRepository` and `AnalyticsLogRepository` may import the writer connection (ESLint rule). Everything else reads through the read-only reader.
- **Data dir:** runtime files live in `DATA_DIR` (default `app/data/`, gitignored). Never write to `course-materials/exercise-data/`.
- **Secrets:** modules that read `OPENROUTER_API_KEY` import `server-only`; no `NEXT_PUBLIC_` variables.
- **Shared contracts:** `src/shared/**` is frozen after T03; propose changes instead of editing.
