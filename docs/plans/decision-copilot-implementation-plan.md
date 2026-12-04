# Implementation Plan — Hardware Service Decision Copilot

> **Status: APPROVED by the human at gate G0 on 2026-12-04 (C-18 accepted).** Approval covers executing the tasks in order through their gates. Each push, PR, publication and merge still needs its own explicit human OK (gates G0a–G6).

**Date:** 2026-12-04 · **Branch:** `my_new_app` · **Orchestrator:** Claude Opus 5.5
**Authoritative sources:**
- [PRD](../PRD.md);
- [ADR-000](../ADR/000-main-architecture.md), [ADR-001](../ADR/001-ai-llm-integration.md), [ADR-002](../ADR/002-decision-pipeline-jev.md), [ADR-003](../ADR/003-database.md), [ADR-004](../ADR/004-frontend.md), [ADR-005](../ADR/005-testing-and-evaluation.md);
- [returns policy](../policies/returns-policy.md), [complaints policy](../policies/complaints-policy.md);
- [design guidelines](../design-guidelines.md);
- [AGENTS.md](../../AGENTS.md).

This plan links to those documents and does not copy them. If a link and this plan disagree, the linked document wins. The orchestrator then records the conflict in §10.

---

## 1. Current state (inspected 2026-12-04)

| Item | Finding |
|---|---|
| Working tree | Clean on `my_new_app`, 2 commits ahead of `main` (`0b816fc` PRD+ADRs, `df7f94b` policies) before T00. Not pushed; `origin` has only `main` |
| Application code | **None.** `app/` contains only `README.md` (course checklist). No `package.json`, no tests, no entry points |
| Docs | PRD, ADR 000–005, both policies and the design guidelines exist. `docs/plans/` is new (this file) |
| Data | `course-materials/exercise-data/` (CSV, `schema.sql`, `load-sqlite.mjs`, 12 `kb/*.md`). The loader was verified on 2026-12-03 in a scratch folder: 60 / 800 / 5042 / 6880 / 435 rows |
| Agents config | No `.claude/agents/`, so there are no named roles. `.claude/settings.json` allow-lists `npm run`, `git add/commit`, etc. The Playwright MCP is enabled. The project's Context7 entry is disabled in `settings.local.json`, but a Context7 MCP from the session configuration works (see C-05) |
| `.gitignore` | Ignores `*.db`, `.env*` (except `.env.example`), `.agent-briefs/` at any depth (briefs stay local, as the user decided) and `playwright-report/` |
| GitHub | `gh` is authenticated as `czuczumcz` (scopes `repo`, `read:org`, `gist`). **`gh` has no default repo, so it resolves to `upstream` (trainer repo).** Upstream issues #4–#36 (T01–T33) and PRs #2/#3 belong to another plan, so do not touch or reuse them. The fork has Issues **disabled**, so tasks are tracked in this plan's Status column only (user decision) |

**Commands verified on this VM:**
- available: `node --version` → v24.22.1 · `npm --version` → 11.19.1 · `gh --version` → 2.103.3 · `opencode --version` → v2.2.5 (OpenRouter credential stored; `openrouter/openai/gpt-6-luna` and the free models `opencode/mimo-v2.6-flash-free` and `opencode/deepseek-v4.1-flash-free` are listed) · `claude --version` → 2.1.335;
- not found: `ctx7`, `playwright-cli`, `pnpm`, `cl` (no C++ build tools).

**Baseline:** there is no application command to run yet, so there is no baseline failure. The first runnable baseline is T01's `npm run build` + `npm run dev`.

---

## 2. Decisions taken for this plan (user, 2026-12-04)

- Task IDs and status live **only in this plan** (no GitHub issues).
- **Fork only:** all GitHub and remote work happens on the fork `czuczumcz/jsystems-claude-code-2026-12` (`origin`). Never push, open PRs, create issues or comment on `upstream`. Read-only `git fetch upstream` is allowed. Every worker brief repeats this rule.
- PRs go from `my_new_app` to **`czuczumcz/jsystems-claude-code-2026-12` `main`**, **one PR per phase**. Every `gh` call uses `-R czuczumcz/jsystems-claude-code-2026-12`, or T00 runs `gh repo set-default czuczumcz/jsystems-claude-code-2026-12`.
- Agent briefs in `docs/.agent-briefs/` stay **uncommitted** (`.gitignore` unchanged). Worker logs go to `docs/.agent-briefs/logs/`, which is also ignored.
- The user creates `app/.env` with `OPENROUTER_API_KEY` before T09. **Soft budget: $5 USD** for all real API calls during the build. Every recording, eval and E2E run logs its cost to `eval/reports/cost-ledger.md`, which is committed. The orchestrator stops and asks when the cumulative total goes above $4.

---

## 3. Agent model and how workers run

- **Orchestrator (Claude Opus 5.5, this session):**
  - makes architectural decisions, resolves contradictions and writes briefs;
  - is the only one who stages, commits, switches branches or opens PRs;
  - reads each diff and reproduces the checks before accepting.
- **Workers:** **ad hoc** Claude Code subagents (Agent tool with `model: sonnet` or `haiku`) and OpenCode headless runs.
  - There are no new role files: each task is one-off, and an exact brief matters more than a role definition. The AGENTS.md `be-dev / fe-dev / qa-engineer` names in the test table are labels, not existing roles (§10 C-01).
  - The harness supports the Agent tool with a per-call model override; this was checked in the session tool list. If it becomes unavailable, the orchestrator runs the same matrix sequentially itself.
- **Model choice rules:**
  - **Sonnet 5.5:** domain logic, routes, UI, tests.
  - **Haiku 5.5:** mechanical, fully specified edits (labels, config files, scripts with an exact spec).
  - **OpenCode + GPT-6 Luna:** read-heavy research: docs verification and API surface checks across many pages. These tasks never edit app code; they write one report file.
  - **OpenCode free model:** throwaway checks only. Free models change, so run `opencode models` first.
  - **Escalation:** after one failed attempt with evidence (failing checks, wrong API), the task moves one tier up (Haiku → Sonnet → Opus orchestrator doing it directly).
- **Docs lookup order for every agent:**
  1. Context7 (MCP after `/mcp` auth, or `npx ctx7@latest`, which needs one approval);
  2. the tool's `--help`;
  3. the web, only as a fallback.
- **Research returns conclusions only:** the worker writes a ≤ 1-page report; the orchestrator does not read raw pages.
- **Review:** each phase gets an independent review by a **fresh** subagent (Opus via `/code-review high`, which does not see the orchestrator's reasoning), then the human.

### 3.1 Running OpenCode headless

Brief file: `docs/.agent-briefs/decision-copilot-<brief>.md`. Run from the repository root in PowerShell:

```powershell
opencode run -m openrouter/openai/gpt-6-luna --title "decision-copilot-<brief>" -f docs/.agent-briefs/decision-copilot-<brief>.md --format json "Follow the attached brief exactly. Write only the output file it names." > docs/.agent-briefs/logs/<brief>.jsonl
```

- **Model flag:** `-m openrouter/openai/gpt-6-luna`; for a free model, `-m opencode/mimo-v2.6-flash-free`.
- **Docs:** OpenCode has the Context7 MCP (global config, verified 2026-12-04). Briefs tell the worker to use its `resolve-library-id` / `query-docs` tools before any web search.
- **Brief:** passed with `-f`; the message only points at it.
- **Permissions:** research briefs run without `--auto`, so permission requests are not auto-approved. The exact headless behaviour (deny or hang) must be checked on the first run, with a 10-minute timeout. Use `--auto` only for a brief that must write its report file, and only after the brief lists the single allowed output path. `--auto` still respects explicit deny rules in the OpenCode config.
- **Output:** JSON event log in `docs/.agent-briefs/logs/` (ignored). The worker's report file is named in the brief.
- **Verification:** `opencode run --help` (checked) lists `-m`, `-f`, `--format`, `--auto` and `--title`.

### 3.2 Brief contents

Compiled just before dispatch and saved to `docs/.agent-briefs/decision-copilot-<task>.md`. Each brief contains:
- the task row;
- exact editable files;
- relevant excerpts of current contracts (types, schemas) and predecessor outputs;
- ordered steps;
- test inputs with expected results;
- the commands to run;
- the concurrent tasks and their files;
- links to the authoritative sections.

The worker returns its diff, the commands it ran with their output, and any contradictions it found. It cannot change scope or accept its own work.

---

## 4. Phases

| Phase | Goal | Tasks | Exit gate |
|---|---|---|---|
| P0 Setup | Plan committed, scaffold builds and starts | T00–T02 | `npm run build` + `npm run dev` start; screenshot of the empty layout |
| P1a Core domain | Deterministic logic with full tests | T03–T08 | `npm run test` green; 100% branches in `server/domain` |
| P1b AI adapters | Real calls captured, clients replay them | T09–T13 | Recordings committed; integration tests replay them |
| P1c Server flows | Case API, pipeline, chat, decision | T14–T17 | Integration suite green on recorded responses |
| P1d UI | Form, workspace, list | T18–T20 | Component tests green; manual run of one case |
| P1e Quality | Eval set, runner, tuning, E2E, QA, review, PR | T21–T27 | Definition of Done P1 (§8) |
| P2 Analytics | Guard, runner, analytics chat, override stats | T28–T34 | Definition of Done P2 (§8) |
| Close-out | Remove plan | T35 | Plan and briefs deleted after merge |

---

## 5. Dependency matrix (authoritative)

Columns: **Owner/model** gives the worker, the model and why. **Verification and handoff** gives the checks the orchestrator reproduces and what passes to the next task. Each task ends with **one commit** (`Area: summary`) after verification. The orchestrator stages **named paths only**; never `git add -A`, `git add .` or `git commit -a` (AGENTS.md). "TDD" means: write the failing behavioural test first, run it and show it fails for the expected reason, then implement (AGENTS.md TDD rules).

### 5.1 Verification commands in a shared checkout

Several workers run at the same time in one checkout (§6), so each one verifies **only its own scope**:
- **Workers** run `npx vitest run <own test paths> --coverage.enabled=false`, plus `npx tsc --noEmit` and `npx eslint <own paths>`. A concurrent task's red tests or half-written modules never block another worker.
- **Coverage** is checked per path by the orchestrator when it accepts a task, e.g. `npx vitest run tests/unit/domain/rules --coverage --coverage.include=src/server/domain/rules/**` (100% branches for `server/domain/**`, ADR-005 §3). The global thresholds in `vitest.config.ts` apply only to the full suite.
- **`npm run build`, `npm run dev` and `npm run start`** are run only by the orchestrator, between tasks, never by a worker inside a parallel window (they share `.next/` and `DATA_DIR`).
- **Full suite** (`npm run test` with coverage, `lint`, `typecheck`, `build`) runs at each integration point: after every parallel window closes and before every phase PR.
- **Runtime check:** every task that changes a route or a screen (T14–T20, T30–T32) ends with evidence from the running app: request/response output (curl or `Invoke-WebRequest`) for API tasks, `npm exec -- playwright-cli` screenshots for UI tasks (AGENTS.md Manual QA). The orchestrator collects it.
- **Real captures for mocks:** a unit or RTL mock of an endpoint is derived from a verbatim capture of the running app (AGENTS.md mock rule), saved under `app/tests/fixtures/captures/` with date, request and service version.
- **Prompt changes:** a task that changes a prompt version re-records the fixtures that depend on it in the same task and logs the cost (ADR-005 §4 "Refresh").

| Task | Observable outcome | PRD/ADR links | Prerequisites | Owner/model | Editable files | Verification and handoff | Status |
|---|---|---|---|---|---|---|---|
| **T00** Plan baseline | Plan committed; `gh` default set to the fork; `docs/.agent-briefs/logs/` exists locally | AGENTS.md Commit Rules | Human approval | Orchestrator (Opus): Git and repo policy | `docs/plans/decision-copilot-implementation-plan.md` | `git log -1` shows `Docs: add implementation plan`; `gh repo set-default --view` → fork | Done |
| **T01** Scaffold | `app/` is a Next 16 project (TS strict, App Router, Tailwind, ESLint, `src/`, npm); all runtime and dev dependencies from ADR-004 §6 step 4 plus `@playwright/cli` (C-04) installed **once** (single lockfile owner); `npm exec -- playwright-cli install` run; shadcn init + primitives + AI Elements patterns; `app/README.md` checklist merged back | [ADR-004 §6](../ADR/004-frontend.md), [ADR-000 D-000-1](../ADR/000-main-architecture.md) | T00 | Subagent · Sonnet 5.5: multi-step CLI work with judgement on prompts | `app/**` (generated), `app/README.md`; orchestrator: `docs/ADR/004-frontend.md` (one line: `@playwright/cli` dev dependency, `create-next-app@16`) in a **separate** `Docs:` commit | `npx create-next-app@16 --help` output saved in the brief (pinned to the Next 16 line, ADR-000 D-000-1); `npm run lint`, `npx tsc --noEmit`, `npm run build` pass with no warnings (TAC-004-01 baseline); `npm run dev` serves http://localhost:3000 (curl 200); `npm ls next ai @ai-sdk/react @openrouter/ai-sdk-provider zod sharp` shows next 16.x, ai 7.x, provider 3.x. Handoff: list of installed versions | Done |
| **T02** Project rules and scripts | `app/AGENTS.md` (short: commands, AI SDK v7 naming table pointer, writer-connection rule, data-dir rule); `package.json` scripts from ADR-004 §6 step 8 **plus `record`** (ADR-005 §4) as stubs, each pointing at its exact target file (`scripts/db-seed.mjs`, `scripts/db-migrate.mjs`, `scripts/db-explain.mjs`, `scripts/record.mjs`, `scripts/eval.mjs`, `scripts/eval-tune.mjs`); `app/data/` in `.gitignore`; root `.env.example` lists every ADR-000 §7 variable plus `ENABLE_ANALYTICS=false` (Phase 2 flag, C-17); `app/.env.example` mirrors it; `vitest.config` (unit + integration projects, coverage thresholds); `playwright.config` (port 3100, `DATA_DIR=./data-e2e`, `channel: 'chrome'`, so no browser download: Chrome is installed, C-04); `npx skills add vercel/ai` | [ADR-000 §7](../ADR/000-main-architecture.md), [ADR-005 §3](../ADR/005-testing-and-evaluation.md), [ADR-004 §6 steps 8–9](../ADR/004-frontend.md) | T01 | Subagent · Haiku 5.5 for `app/AGENTS.md`, `app/package.json` (scripts only), `app/.env.example`, `app/vitest.config.ts`, `app/playwright.config.ts`. Orchestrator applies the shared files `.gitignore`, `.env.example`, `skills-lock.json` and the one-line ADR-000 §7 addition for `ENABLE_ANALYTICS` | `app/AGENTS.md`, `app/package.json` (scripts only), `app/.env.example`, `app/vitest.config.ts`, `app/playwright.config.ts`; orchestrator: `.gitignore`, `.env.example`, `skills-lock.json`, `docs/ADR/000-main-architecture.md` (§7, one line) | `npm run test` runs (0 tests, exit 0, with "no tests" allowed); `npm run typecheck`, `npm run lint` pass; `npm exec -- playwright test --list` launches with `channel: 'chrome'`; `git diff .gitignore` adds only `app/data/`, `app/data-e2e/`. Handoff: script names and target files | Done |
| **T03** Shared contracts | zod schemas and enums: case form (AC-01..04, AC-10 limits), decisions, routing, reason categories per type, Polish labels; **every cross-module type**: `RuleResults`, `ProductCard`, `ImageAnalysis`, `Proposal`/`FinalizedProposal`, `JevAnswers`, API DTOs (order, case, case list row, meta) and the UI data-part schemas `data-progress`, `data-panel`, `data-error` (ADR-001 §4, ADR-002 §4.1); `server/config` reading env + `decision-config.json` (pinned-version check) + `kb-metadata.json` | [PRD AC-01..04, AC-57, AC-58](../PRD.md), [ADR-000 §4–5, D-000-3](../ADR/000-main-architecture.md), [ADR-002 §3.6, §4.4](../ADR/002-decision-pipeline-jev.md) | T02 | Subagent · Sonnet 5.5: contract design used by every later task | `app/src/shared/**`, `app/src/server/config/**`, `app/config/decision-config.json`, `app/config/kb-metadata.json`, `app/tests/unit/shared/**`, `app/tests/unit/config/**` | TDD: schema tests (empty complaint description → Polish error; future date; 6/3 reasons per type; `JEV_MODEL=~typesafe/jev-latest` rejected, TAC-002-03). Handoff: exported type names. **Freeze:** later changes to these files go through the orchestrator only | Done |
| **T04** Dates + rules engine | `domain/dates`, `domain/rules` with all hard rules mapped to policy IDs | [PRD AC-18..24](../PRD.md), [ADR-002 §3.2–3.3, §4.1](../ADR/002-decision-pipeline-jev.md) | T03 | Subagent · Sonnet 5.5: correctness-critical pure logic | `app/src/server/domain/dates/**`, `app/src/server/domain/rules/**`, `app/tests/unit/domain/dates/**`, `app/tests/unit/domain/rules/**` | TDD from the [ADR-002 §8 table](../ADR/002-decision-pipeline-jev.md): day 14/15, month 24/25, 2024-02-29 clamp, order date wins, cancelled/pending, uncovered reasons; 100% branch coverage. Concurrent: T05, T06, T07, T09, T13 | Done |
| **T05** Knowledge base + policies loader | Card parser (12 cards), product-name resolver, keyword search, kb-metadata consistency test, policy rule-ID parser (ZW/RK/OG) | [ADR-002 §3.5–3.6, D-002-4, D-002-5](../ADR/002-decision-pipeline-jev.md), [ADR-001 §3.8](../ADR/001-ai-llm-integration.md) | T03 | Subagent · Sonnet 5.5: parsing with Polish normalization | `app/src/server/kb/**`, `app/src/server/policies/**`, `app/tests/unit/kb/**`, `app/tests/unit/policies/**` | TDD: `knownIssueListed` true for products 1, 3, 5, 8, 9, 10; false otherwise; X13 Air text kept; "nexon x15" → 1; policy parser returns 20 IDs. Concurrent: T04, T06, T07 | Done |
| **T06** Database layer | `db:seed` (existing loader, cwd `DATA_DIR`), `lab-indexes.sql`, migrations runner + `0001_init.sql` (all P1 tables), writer/reader connections with authorizer, `OrderReadRepository`, the **full** `CaseRepository` interface from ADR-003 §5 (cases, steps, messages, proposals incl. `source=chat` revisions, final decision, `claimAnalysis`) and the case-list query with the AC-50 joins (used by T14 and T18), ESLint restricted-import rule, `db:explain`; `src/instrumentation.ts` startup hook: writes `DATA_DIR/.server.lock` (ADR-003 §3.3), logs model IDs and fails fast on a missing `OPENROUTER_API_KEY` (ADR-001 §3.2) | [ADR-003 §3–6, D-003-1..4](../ADR/003-database.md), [PRD AC-44, AC-49](../PRD.md) | T03 | Subagent · Sonnet 5.5: schema + safety rules | `app/db/**`, `app/scripts/db-*.mjs`, `app/src/server/db/**`, `app/src/instrumentation.ts`, `app/eslint.config.mjs` (one rule block), `app/tests/integration/db/**`, `app/tests/unit/instrumentation/**`, `app/tests/global-setup.ts` | TDD integration on temporary copies (ADR-003 §10 table): row counts, read-only write fails, idempotent `createCase`, `claimAnalysis` race, decision lock, checksum guard, seed refuses while `.server.lock` exists, list query returns AC-50 columns; startup hook test: missing key → clear error; `npm run db:setup` twice gives the same result; `db:explain` shows `USING INDEX` ×5 (TAC-003-05); hash of `course-materials/exercise-data` unchanged (TAC-003-01). **Serialize** any later migration through the orchestrator | Done |
| **T07** Image processing | Content-type detection (JPEG/PNG/WebP magic bytes), size limits, sharp compression to ≤ 1568 px / ≤ 1 MB JPEG, storage under `uploads/` | [PRD AC-10, AC-13](../PRD.md), [ADR-001 D-001-6](../ADR/001-ai-llm-integration.md) | T03 | Subagent · Sonnet 5.5 | `app/src/server/images/**`, `app/tests/integration/images/**` | TDD with the **real** files in `assets/example-images/` (never generated images): `laptop-1.png` (JPEG content) accepted and output ≤ 1568 px, ≤ 1 MB; WebP accepted; a text file renamed `.jpg` rejected with 415 code; 11 MB buffer rejected. Concurrent: T04–T06 | Done |
| **T08** Routing + finalize + injection | `applyThresholds`, `finalize` (conflict table, AC-28 conditions), chat revision validation, injection heuristic | [PRD AC-23, AC-27..30, AC-33, AC-34, AC-37, AC-42](../PRD.md), [ADR-002 §3.4, §3.7, §4.4–4.5](../ADR/002-decision-pipeline-jev.md) | T04 | Subagent · Sonnet 5.5; orchestrator reviews the matrix line by line (highest-risk logic) | `app/src/server/domain/routing/**`, `app/src/server/domain/injection/**`, `app/tests/unit/domain/routing/**`, `app/tests/unit/domain/injection/**` | TDD from the ADR-002 §8 table + property test (TAC-002-04: random Jev/agent inputs never break a hard rule); threshold exactly at the boundary counts as met; 100% branches | Done |
| **T09** Jev contract capture + recorder | `npm run record` tool (sanitizer: no key, image bytes → SHA-256); first **real** Decisions API capture for one synthetic complaint state; 429/529 attempt documented; Jev cost added to the ledger | [ADR-005 §4](../ADR/005-testing-and-evaluation.md), [ADR-002 §2, §4.2–4.3](../ADR/002-decision-pipeline-jev.md), AGENTS.md mock rule | T03; **user has created `app/.env`** | Research: OpenCode · GPT-6 Luna reads the Decisions API reference and TypeSafe pages and writes `docs/.agent-briefs/logs/jev-api-report.md` (conclusions only). Code: Subagent · Sonnet 5.5 | `app/scripts/record.mjs`, `app/src/server/testing/recorder/**`, `app/tests/fixtures/recordings/jev-*.json`, `app/tests/fixtures/recordings/README.md`, `app/tests/unit/recorder/**`, `eval/reports/cost-ledger.md` | Recording has `capturedAt`, `target`, sanitized request, response `status`, headers, `body`, `model` (snapshot) and service version, and no `sk-or-` (TAC-005-04, AGENTS.md mock rule); the sanitizer unit test passes. If the response shape differs from ADR-002 §2, **stop**: the orchestrator amends ADR-002 before T10 | Todo |
| **T10** Jev client | `buildJevRequest` (exact state keys and questions), `callJev` with retries and zod answer validation | [PRD AC-25, AC-26](../PRD.md), [ADR-002 §3.8, §4.2–4.3, D-002-1](../ADR/002-decision-pipeline-jev.md) | T04, T09 | Subagent · Sonnet 5.5 | `app/src/server/jev/**`, `app/prompts/jev-questions.json`, `app/tests/unit/jev/**`, `app/tests/integration/jev/**` | TDD: the request has no date strings or day/month keys (TAC-002-02); safest-first option order; replayed 200 / 429→200 / 400 / timeout behave as in the ADR-002 §8 table; `refusal` = below threshold | Partial (request builder; callJev waits for G0a/T09) |
| **T11** Model factory + vision step | OpenRouter model factory with per-step overrides; image-analysis step (complaint/return prompts, `Output.object`); real captures for one complaint and one return image | [PRD AC-14..17](../PRD.md), [ADR-001 §3.1–3.3, D-001-1](../ADR/001-ai-llm-integration.md) | T03, T07, T09 (recorder) | Subagent · Sonnet 5.5; a v7 API check by OpenCode · GPT-6 Luna (report on `Output.object`, file parts, provider options, mock model names in `ai/test`) runs first | `app/src/server/ai/models/**`, `app/src/server/ai/steps/analyze-image/**`, `app/src/server/ai/schemas/image*.ts`, `app/prompts/image-*.md`, `app/tests/unit/ai/models/**`, `app/tests/integration/ai/analyze-image/**`, `app/tests/fixtures/recordings/vision-*.json` | TDD: factory overrides (TAC-001-06); the captured request contains no description text (TAC-001-02); replay parses `ImageAnalysis` and the description contains the AC-14/AC-15 required elements (schema fields non-empty, asserted on both captures); invalid output once → retry, twice → failed; no v6 identifiers (TAC-001-01). Concurrent: T12 after T08 | Todo |
| **T12** Agent proposal + composer | Proposal step (return/complaint prompts, policy injection, `Output.object`, cited-ID validation); pure first-message composer; real captures for one complaint and one return proposal | [PRD AC-31..37, §11.5](../PRD.md), [ADR-001 §3.4–3.5, §3.8, D-001-3](../ADR/001-ai-llm-integration.md) | T05, T08, T11 | Subagent · Sonnet 5.5 | `app/src/server/ai/steps/propose-decision/**`, `app/src/server/ai/compose-first-message/**`, `app/src/server/ai/schemas/proposal*.ts`, `app/prompts/agent-*.md`, `app/tests/unit/ai/compose/**`, `app/tests/integration/ai/propose/**`, `app/tests/fixtures/recordings/agent-*.json` | TDD: composer section order + disclaimer last (TAC-001-03); "Konflikt ocen" only on conflict; "Reguła rozstrzygająca" on override (TAC-001-04); card-verdict wording per AC-36; an unknown rule ID is schema-invalid | Partial (first-message composer; agent step waits for G0a) |
| **T13** Spike: analyze trigger without a user message | Short report + throwaway proof that `useChat` (AI SDK 7) can start an assistant stream with body `{trigger}` and no user message, or confirmation that the documented fallback is needed | [ADR-001 §3.6](../ADR/001-ai-llm-integration.md) | T01 | OpenCode · GPT-6 Luna (docs research) → Subagent · Sonnet 5.5 (10-line proof in a scratch route, then deleted) | `docs/.agent-briefs/logs/trigger-spike.md` only (not committed); no app files kept | The report cites Context7 `/vercel/ai` passages. If neither the clean method nor the fallback works → **proposed ADR-001 amendment** before T15. No commit (findings go into the T15 brief) | Done |
| **T14** Case APIs | `GET /api/orders/{id}`, `POST /api/cases` (multipart, idempotent `submissionId`, content check, compression, mismatch computation), `GET /api/cases/{id}`, `GET /api/cases/{id}/image`, `GET /api/cases`, `GET /api/meta` | [PRD AC-05..12, AC-21, AC-44, AC-50](../PRD.md), [ADR-000 §6](../ADR/000-main-architecture.md) | T05, T06, T07 | Subagent · Sonnet 5.5 | `app/src/app/api/orders/**`, `app/src/app/api/cases/route.ts`, `app/src/app/api/cases/[id]/route.ts`, `app/src/app/api/cases/[id]/image/**`, `app/src/app/api/meta/**`, `app/src/server/services/case-service/**`, `app/tests/integration/api/cases/**` | TDD integration: order 4868 → 200 within 2 s (AC-05); history counts per AC-09; unknown order → 404 Polish message; same `submissionId` twice → one case; 9.9 MB upload accepted, 413/415 errors (C-12); the stored image ≤ 1 MB. Runtime check: real requests against `npm run dev` (orchestrator). Handoff: **verbatim captures** of `/api/orders/4868`, the 404, `POST /api/cases` and `GET /api/cases` in `app/tests/fixtures/captures/` for T18–T20 | Done |
| **T15** Pipeline service + analyze/retry route | Pipeline runs image → rules → jev → agent → finalize with per-step persistence, timeouts and degrade-to-human; `POST /api/cases/{id}/chat` `analyze`/`retry` streams `data-progress`, `data-panel`, `data-error` and the first message; status claim prevents double runs; `runPipeline` accepts injected `imageAnalysis` and `businessDate` for the headless eval (ADR-005 §5.3) | [PRD 4.1, 4.2, 4.8, AC-35, AC-45, AC-46](../PRD.md), [ADR-001 §3.6](../ADR/001-ai-llm-integration.md), [ADR-002 §3.1](../ADR/002-decision-pipeline-jev.md) | T08, T10, T11, T12, T13, T14 | Subagent · Sonnet 5.5; orchestrator integrates (shared route file with T16) | `app/src/server/services/pipeline-service/**`, `app/src/app/api/cases/[id]/chat/route.ts` (analyze/retry branch), `app/src/server/ai/stream/**`, `app/tests/integration/pipeline/**` | Integration on recordings: the stream has 4 progress steps done, a panel and text; the message persisted; second `analyze` → 409; Jev 529×3 → step failed, routing human, retry reruns jev + agent only; agent invalid twice → `data-error`, no proposal (TAC-05); every `case_steps` row stores model, prompt version, usage and cost, the `jev` row also the thresholds (TAC-001-05, TAC-002-05); injected `imageAnalysis`/`businessDate` skip the image step and change the rule dates. Runtime check: one real `analyze` against `npm run dev`; its UI stream saved verbatim to `app/tests/fixtures/captures/` for T20. **Integration check after T08–T14** | Todo |
| **T16** Follow-up chat + tools | `trigger: "message"` branch: dossier rebuild, 4 tools (`lookupOrder`, `customerHistory`, `searchProductCards`, `proposeRevision`), revision persistence, lock check; chat-turn recordings | [PRD 4.6, AC-39..43](../PRD.md), [ADR-001 §3.7, §5, D-001-5](../ADR/001-ai-llm-integration.md) | T15 | Subagent · Sonnet 5.5 (same file as T15, so sequential) | `app/src/server/ai/tools/**`, `app/src/server/ai/chat/**`, `app/src/app/api/cases/[id]/chat/route.ts` (message branch), `app/tests/integration/chat/**`, `app/tests/fixtures/recordings/chat-*.json` | Integration: dossier contains the AC-40 elements (unit test on the builder); DB row counts unchanged by tools; day-20 return revision rejected, no proposal row; accepted revision → seq 2 `source=chat`; locked case → 409; off-topic question (AC-43): recorded turn has no tool call and a short scope reply (structural check), plus one manual-QA step in T25. Runtime check: one real follow-up turn | Todo |
| **T17** Decision route | `POST /api/cases/{id}/decision` confirm/override with lock | [PRD 4.7, AC-47, AC-48](../PRD.md), [ADR-000 §6](../ADR/000-main-architecture.md) | T14 | Subagent · Haiku 5.5: small, fully specified | `app/src/app/api/cases/[id]/decision/**`, `app/src/server/services/case-service/decision*` (confirm/override live in case-service, ADR-000 §4; T14 owns the rest of that folder and is finished first), `app/tests/integration/api/decision/**` | TDD: confirm → `ai`; override with 9-char reason → 400; second decision → 409; confirm without proposal → 409. Runtime check: real requests. Concurrent: T15 (disjoint files) | Done |
| **T18** Theme, layout, case list | Tailwind tokens from `assets/design-tokens.json`, Aspekta via `next/font/local`, header with logo + nav + business date, `/` redirect, `/cases` table with empty/loading states | [PRD §9 common layout, §9.3, AC-50, AC-51, AC-58](../PRD.md), [ADR-004 §3.1, §3.8](../ADR/004-frontend.md), [design guidelines](../design-guidelines.md) | T03, T06 (list query) | Subagent · Sonnet 5.5 | `app/src/app/layout.tsx`, `app/src/app/globals.css`, `app/src/app/page.tsx`, `app/src/app/cases/page.tsx`, `app/src/components/layout/**`, `app/src/components/case-list/**`, `app/src/fonts/**`, `app/public/logo.svg`, `app/tests/unit/components/case-list/**` | Component tests: empty state text; row click link. Screenshot of `/cases` compared with `assets/homepage.png` (primary colour, pill buttons, font). Concurrent: T14–T17 (disjoint) | Done |
| **T19** Case form | `/cases/new` with order lookup, item picker, mismatch warning, image pre-check + thumbnail, submit → navigate | [PRD 4.1–4.5, AC-01..12, §9.1](../PRD.md), [ADR-004 §3.2](../ADR/004-frontend.md) | T14, T18 | Subagent · Sonnet 5.5 | `app/src/app/cases/new/**`, `app/src/components/form/**`, `app/tests/unit/components/form/**` | RTL tests from the [ADR-004 §9 table](../ADR/004-frontend.md), with fetch mocks derived from the T14 captures; history counts shown (AC-09); manual (`playwright-cli` screenshots): order 4868 loads, the mismatch warning appears after a date change | Done |
| **T20** Case workspace | `/cases/[id]`: `useChat` + parts rendering, `PipelineProgress`, `SidePanel`, `DecisionBar`, `OverrideDialog`, locked state, reload during `running` | [PRD 4.6–4.8, AC-35, AC-38..43, AC-47, AC-48, §9.2](../PRD.md), [ADR-004 §3.3–3.6](../ADR/004-frontend.md) | T15, T16, T17, T18, T13 findings | Subagent · Sonnet 5.5 | `app/src/app/cases/[id]/**`, `app/src/components/case/**`, `app/tests/unit/components/case/**`, `app/tests/e2e/complaint.spec.ts` (smoke version; T24 extends it) | RTL tests on the T15 stream capture (parts rendering, image description in the panel (AC-17), panel thresholds, input disabled while streaming (AC-39), decision-bar labels); first E2E smoke `complaint.spec` written here and run before this commit (D-005-2, C-18); **manual runtime check**: `npm run dev`, create one complaint with `laptop-2.webp`, watch progress → message → ask a question → confirm → reload locked. Console clean | Todo |
| **T21** Evaluation set | `eval/cases.jsonl` with ≥ 30 cases covering the [ADR-005 §5.2 table](../ADR/005-testing-and-evaluation.md), exact order IDs queried from `lab.db`, reasons citing ZW/RK/OG IDs | [PRD AC-52, AC-53](../PRD.md), [ADR-005 §5.1–5.2](../ADR/005-testing-and-evaluation.md), policies | T05, T06 | Subagent · Sonnet 5.5 drafts; **human review gate** for the labels (labels define correctness) | `eval/cases.jsonl`, `app/tests/unit/eval/cases-schema.test.ts` | Schema/coverage unit test (ADR-005 §10); the human approves the labels before T22 runs against real models. Can start right after T06 (parallel with P1b/P1c) | Draft (waits for G3 label review) |
| **T22** Eval runner + tuner | `npm run eval` (headless pipeline, synthetic `imageAnalysis`, `--repeat`, `--filter`, report with per-category errors, hard-rule gate, cost) and `npm run eval:tune` (grid search on stored answers) | [PRD AC-54..56](../PRD.md), [ADR-005 §5.3–5.4](../ADR/005-testing-and-evaluation.md) | T15, T21 | Subagent · Sonnet 5.5 | `app/scripts/eval*.mjs`, `app/src/server/eval/**`, `app/tests/unit/eval/**`, `.gitignore` (`eval/reports/*` except the ledger and the tuned report; orchestrator applies) | Unit: tuner objective gives zero wrong-`auto` on synthetic answers; runner exits non-zero on a forced hard-rule failure. First real run with `--repeat 1`; cost in the ledger; `course-materials/exercise-data` hash unchanged afterwards (TAC-003-01) | Todo |
| **T23** Threshold tuning | Real `npm run eval --repeat 3`, `eval:tune`, `decision-config.json` updated, report committed and referenced in `thresholdsTunedOn` | [PRD AC-55](../PRD.md), [ADR-002 §4.4, D-002-3](../ADR/002-decision-pipeline-jev.md) | T22 | Orchestrator (Opus): judgement on overfitting; human approves the config diff | `app/config/decision-config.json`, `eval/reports/<id>/report.{json,md}`, `eval/reports/cost-ledger.md` | Hard-rule cases 100% across 3 repeats (AC-56); zero wrong-`auto`; TAC-005-02 | Todo |
| **T24** E2E Phase 1 | `complaint.spec`, `return.spec`, `blocked-drop-table.spec` (MVP part; Phase 2 part `fixme`) on the real stack and real models | [ADR-005 §6](../ADR/005-testing-and-evaluation.md), [PRD AC-37, AC-47, AC-48](../PRD.md) | T19, T20, T23 | Subagent · Sonnet 5.5 | `app/tests/e2e/**`, `app/tests/e2e/global-setup.ts` | `npm run test:e2e` passes 3 consecutive runs (TAC-005-03); skipped specs listed; row counts of **every** `lab.db` table unchanged before/after (TAC-003-02); no English enum value visible on any page (TAC-004-02); no `sk-or-` in `.next/` build output or in any network response (AC-59, TAC-03); `npm run build` with no warnings and the `server-only` guard in place (TAC-004-01, TAC-004-03); exercise-data hash unchanged (TAC-003-01); cost in the ledger | Todo |
| **T25** Manual QA Phase 1 | Playwright-driven walkthrough of every P1 screen with all 5 example images; screenshots; time-to-first-token per image | AGENTS.md Manual QA, [ADR-005 §7](../ADR/005-testing-and-evaluation.md), [ADR-000 TAC-06](../ADR/000-main-architecture.md), [ADR-004 TAC-004-04](../ADR/004-frontend.md) | T24 | Orchestrator with `npm exec -- playwright-cli` (AGENTS.md; Playwright MCP as fallback; see §10 C-04) | `docs/qa/phase-1/` (screenshots + `report.md`) | Report lists steps, screenshots, console errors (none), brand comparison, TTFT ≤ 60 s each; defects → fix tasks before T26 | Todo |
| **T26** Independent review Phase 1 | Review of the full P1 diff against PRD/ADRs, security (secrets, injection, read-only), streaming/error paths | AGENTS.md Code Review Rules | T25 | Fresh subagent · Opus (`/code-review high`), no orchestrator context; then human | none (findings only) | Findings with failing scenarios; each fixed or explicitly accepted by the human; checks re-run | Todo |
| **T27** Phase 1 PR | Push `my_new_app`; PR to fork `main` with evidence (separate build/test/startup/E2E/QA results, cost) | AGENTS.md Commit Rules, §2 | T26 + human OK to push | Orchestrator (Opus) | PR body only | `gh pr create -R czuczumcz/jsystems-claude-code-2026-12 --base main`; merge is the human's decision | Todo |
| **T28** SQL guard | `domain/sql-guard` (6 steps, reason codes) | [PRD AC-63](../PRD.md), [ADR-003 §7.1–7.2](../ADR/003-database.md) | T27 merged (or human allows stacking) | Subagent · Sonnet 5.5 | `app/src/server/domain/sql-guard/**`, `app/tests/unit/domain/sql-guard/**` | TDD from the ADR-003 §10 guard rows; 100% branches | Todo |
| **T29** Analytics runner + audit | Migration `0002_analytics.sql`; forked runner process with kill-on-timeout and respawn; row-limit wrap; `AnalyticsLogRepository`; retry counter | [PRD AC-63..66](../PRD.md), [ADR-003 §7.3, D-003-5](../ADR/003-database.md) | T28 | Subagent · Sonnet 5.5 (migration serialized by orchestrator) | `app/db/migrations/0002_analytics.sql`, `app/src/server/services/analytics-runner/**`, `app/src/server/db/repositories/analytics-log*`, `app/tests/integration/analytics/**` | Integration: timeout ≤ timeout + 1.5 s and the next query succeeds (TAC-003-04); 200-row truncation; one log row per attempt (TAC-003-03); 4th attempt `RETRY_LIMIT` | Todo |
| **T30** Analytics agent route | `POST /api/analytics/chat` with schema doc, examples, `runSql` tool, clarifying-question behaviour | [PRD 4.10, AC-60..62, §11.8](../PRD.md), [ADR-003 §7.1](../ADR/003-database.md) | T29 | Subagent · Sonnet 5.5 | `app/src/app/api/analytics/chat/**`, `app/src/server/services/analytics-service/**`, `app/prompts/analytics*.md`, `app/tests/integration/analytics-chat/**`, `app/tests/fixtures/recordings/analytics-*.json` | Integration on recordings: tool part + summary; "ostatnio" question → clarifying question and **no** `runSql` call (AC-61); the `DROP TABLE` request is rejected and logged. Runtime check: one real question | Todo |
| **T31** Analytics UI | `/analytics` chat, `ResultTable`, "Pokaż SQL", example chips; nav item shown only when `ENABLE_ANALYTICS=true` (C-17) | [PRD §9.4](../PRD.md), [ADR-004 §3.7](../ADR/004-frontend.md) | T30, T18 | Subagent · Sonnet 5.5 | `app/src/app/analytics/page.tsx`, `app/src/components/analytics/**`, `app/src/components/layout/nav*` (flag only; orchestrator merges), `app/tests/unit/components/analytics/**` | RTL tests; manual run of the two PRD example questions | Todo |
| **T32** Override statistics | `GET /api/analytics/overrides` (3 parameterized queries) + `/analytics/overrides` page | [PRD 4.11, AC-67, §9.5](../PRD.md), [ADR-003 §7.4](../ADR/003-database.md) | T29, T18 | Subagent · Haiku 5.5 (exact queries given in the brief) | `app/src/app/api/analytics/overrides/**`, `app/src/app/analytics/overrides/**`, `app/src/server/db/repositories/analytics-read*`, `app/tests/integration/overrides/**` | 3 ai + 1 human → 25.0%; an empty period → zeros. Concurrent: T30–T31 | Todo |
| **T33** Phase 2 eval + E2E | Analytics question set with expected numbers (computed by the orchestrator with direct SQL); Phase 2 part of `blocked-drop-table.spec` enabled | [ADR-005 §6](../ADR/005-testing-and-evaluation.md), [PRD AC-61..65](../PRD.md) | T30–T32 | Subagent · Sonnet 5.5 | `eval/analytics-questions.jsonl`, `app/scripts/eval-analytics.mjs`, `app/tests/e2e/blocked-drop-table.spec.ts` | `node scripts/eval-analytics.mjs` runs the question set and reports matched numbers and clarifying questions; E2E 3 consecutive passes; no table dropped; cost in the ledger | Todo |
| **T34** Phase 2 QA, review, PR | Manual QA screenshots, fresh-agent review, PR to fork `main` | AGENTS.md Manual QA + Review | T33 + human OK | Orchestrator + fresh Opus reviewer + human | `docs/qa/phase-2/`, PR body | As T25–T27 | Todo |
| **T35** Close-out | After both PRs are merged: delete this plan and local briefs (Git history keeps them); final status note in the PR thread | User instruction | Both PRs merged **and** human OK for the push/PR of the deletion commit and for the PR comment | Orchestrator | `docs/plans/decision-copilot-implementation-plan.md` (delete) | `Docs: remove completed implementation plan` commit | Todo |

---

## 6. Critical path, parallelism and hotspots

**Critical path:** T00 → T01 → T02 → T03 → T04 → T08 → T12 (needs T11, which needs T07 and T09) → T15, then two branches that meet at T24:
- T15 → T16 → T20 → T24;
- T15 → T22 → T23 → T24;

and then T24 → T25 → T26 → T27.
Second chain: T06 → T14 → T15. Third: T21 (human label review) → T22.

**Parallel windows** (independent inputs, disjoint files; every brief lists the concurrent tasks):

| Window | Tasks |
|---|---|
| A (after T03) | T04, T05, T06, T07, T09 research + recorder, T13 spike |
| B (after T04/T06) | T08, T21 draft, T18 |
| C (after T14) | T15 → T16 (sequential, shared route file) in parallel with T17, T19 |
| D (Phase 2) | T30 and T32 in parallel after T29; T31 after T30 |

**Shared-file hotspots**, owned by the orchestrator. A worker that needs a change reports it instead of editing:

| File | Owner rule |
|---|---|
| `app/package.json`, `app/package-lock.json` | All dependencies are installed in T01. A missing dependency → the orchestrator installs it between tasks. Never two installs in parallel |
| `app/src/shared/**` | Frozen after T03; changes go through the orchestrator |
| `app/src/server/db/repositories/**` | T06 delivers the full interface; T29/T32 add their own analytics files; any other change goes through the orchestrator |
| `app/src/server/services/case-service/**` | T14 creates it; T17 adds only `decision*` after T14 is committed |
| `app/tests/e2e/**` | T20 adds the smoke `complaint.spec`; T24 owns the folder afterwards; T33 edits only `blocked-drop-table.spec.ts` |
| `app/db/migrations/**` | One migration per task, serialized (T06, T29) |
| `app/config/decision-config.json` | T03 creates it, T23 tunes it; nobody else edits it |
| `app/src/app/api/cases/[id]/chat/route.ts` | T15, then T16, strictly sequential |
| `app/eslint.config.mjs`, `tsconfig.json`, `vitest.config.ts`, `playwright.config.ts` | T01/T02/T06 only |
| `.gitignore`, `.env.example`, `skills-lock.json` | Orchestrator applies (also in T02) |
| `app/AGENTS.md` | T02's worker writes it; later changes through the orchestrator |
| Navigation component | T18 creates it; T31 adds the flagged item through the orchestrator |

**Checkout:** one shared checkout on `my_new_app`. No worktrees are planned, because every parallel window has disjoint files. If two tasks ever need the same file at the same time, the orchestrator serializes them and does not create a worktree.

---

## 7. Failure, rollback and fallback

- **Failing task:**
  - The orchestrator does not commit.
  - It discards the worker's edits for that task's files only (`git restore <paths>`, never a blanket reset), refines the brief and re-dispatches once.
  - A second failure escalates the model tier (§3).
  - A shared-contract change discovered mid-task stops the task and goes to the orchestrator.
- **Committed regression:** `git revert <commit>` (no history rewrite on the shared branch). Fix forward in a new task row (`T<n>a`).
- **External outage:**
  - OpenRouter or Jev down → unit and integration work continues on recordings; recording, eval, E2E and QA rows wait.
  - Jev's Alpha endpoint shape changes → recapture (T09 procedure), amend ADR-002, update the T10 schema.
- **Budget:** over $4 cumulative → stop and ask (§2). The ledger counts **every** real call on the OpenRouter key: recordings, runtime checks, E2E, eval, manual QA (T19, T20, T25, T34) and OpenCode research runs (cost from the `--format json` log, or the OpenRouter activity page).
- **Tooling:** if the Agent tool or OpenCode fails, the orchestrator executes rows sequentially. If Context7 stays unauthenticated, agents use `npx ctx7@latest` (one approval), then official docs.
- **Smaller fallback (time or model access runs out), in order of what to drop:**
  1. Phase 2 entirely (T28–T34).
  2. Threshold tuning beyond one run: keep the initial thresholds and document them as untuned. This violates AC-55, so the human must accept it.
  3. Chat revisions (`proposeRevision`): the chat stays Q&A with the other three tools, and AC-42 is deferred.
  4. The "Ponów analizę" retry: failures are still saved and routed to a human, and AC-46 is deferred.

  The minimum shippable slice is T00–T22, T24, T25, T26, T27, with T16 reduced to three tools and T23 replaced by "initial thresholds kept, documented as untuned". The second needs the human to accept the AC-55 deviation, and T24 then depends on T22 instead of T23. T13 and T16 cannot be dropped: T15 needs the trigger decision and `return.spec` (ADR-005 §6) needs a chat question.

---

## 8. Definition of Done

**Per task:**
- the failing test was written first and seen failing;
- the scoped checks (§5.1) pass with no new warnings;
- the orchestrator reproduced the checks, including per-path coverage;
- tasks that change a route or a screen have runtime evidence from the running app (§5.1); from T20 on, tasks that change the pipeline or the UI flow also run `npm run test:e2e` before the commit (D-005-2);
- one focused commit with named paths staged;
- Status = Done.

**Phase 1 (MVP):**
- every PRD Phase 1 AC (AC-01..AC-59) is covered by at least one automated test or by an explicit manual-QA step, as mapped in §5 (each AC and TAC is named in a task's verification column); the PR body repeats the map with test names;
- every ADR TAC for Phase 1 areas is met;
- `npm run lint`, `npm run typecheck`, `npm run test` (counts, 0 skipped except Phase 2 `fixme`), `npm run build` and `npm run start` are reported as separate results;
- E2E is green 3× on real models;
- thresholds are tuned and committed with their report;
- manual QA report and screenshots exist;
- the independent review findings are resolved;
- cost ledger ≤ $5;
- the PR is opened to the fork's `main`.

**Phase 2:** AC-60..AC-67 are covered, ADR-003 TACs for analytics are met, the Phase 2 E2E is green 3×, QA and review are done, and the PR is opened.

**Whole plan:** both PRs merged by the human → T35 removes this plan.

---

## 9. Review gates

| Gate | When | Who |
|---|---|---|
| G0 | This draft | Human approves or edits the plan → T00 |
| G0a | Before T09 | Human confirms `app/.env` exists with `OPENROUTER_API_KEY`; the orchestrator checks only that the variable is set, never prints it |
| G1 | After T09 | Orchestrator confirms the Jev shape matches ADR-002 (else ADR amendment, human approves) |
| G2 | After T13 | Orchestrator picks the trigger mechanism (else proposed ADR-001 amendment, human approves) |
| G3 | After T21 | Human approves the eval labels |
| G4 | After T23 | Human approves the threshold diff |
| G5 | T26 / T34 | Fresh-agent review + human |
| G6 | T27 / T34 | Human authorizes push + PR; merge is the human's decision |

---

## 10. Contradictions and ambiguities found (plan × PRD × ADRs × AGENTS.md)

| ID | Where | Issue | Proposed resolution (orchestrator) |
|---|---|---|---|
| C-01 | AGENTS.md "Test Strategy" table | Names `be-dev`, `fe-dev`, `qa-engineer` as owners; no such roles exist (AGENTS.md also says the examples are inert) | Treat as labels; ad hoc subagents per §3 |
| C-02 | AGENTS.md "Env Vars" vs Next.js | AGENTS.md and ADR-000 §7 point at the root `.env.example`, but Next.js loads `.env` from its project root `app/` | Root `.env.example` stays canonical; T02 mirrors it into `app/.env.example`; the user creates `app/.env` |
| C-03 | User request vs `.gitignore` | User asked for briefs to be committed; `.gitignore` ignores `.agent-briefs/` | Resolved by the user: briefs stay uncommitted |
| C-04 | AGENTS.md Manual QA vs ADR-004 §6 | **Checked 2026-12-04:** "Playwright CLI" in AGENTS.md is Microsoft's agent browser CLI, `@playwright/cli` (binary `playwright-cli`, npm 0.1.25; Context7 `/microsoft/playwright-cli`). It is not the `npx playwright` test runner. The repo already expects it: `.gitignore` has `.playwright-cli`, and the `create-design-system` skill setup installs `@playwright/cli`. It is not installed on the VM. Chrome and Edge are both installed. ADR-004 §6 step 4 does not list it | **Resolved:** T01 adds `@playwright/cli` as an **app devDependency** (lockfile owner; no global install), then runs `npm exec -- playwright-cli install` once and inspects any `.playwright/` or `.gitignore` change. Manual QA (T25, T34) uses `npm exec -- playwright-cli open http://localhost:3000`, `snapshot`, `upload`, `screenshot --filename=…` and `console`. The Playwright MCP is the fallback. ADR-004 §6 gets a one-line addition in T01's commit |
| C-05 | AGENTS.md docs lookup vs environment | **Checked 2026-12-04:** the Context7 MCP **works in this Claude Code session**: `query-docs /vercel/ai` (version 7) returned `ai@7.0.0` docs. The project entry in `.mcp.json` (with `CONTEXT7_API_KEY`) stays disabled in `settings.local.json`; the working server comes from the session's own configuration. **OpenCode has no MCP servers** (`opencode mcp list` → "No MCP servers configured"). `ctx7` is not installed globally (npm has `ctx7@0.13.1`) **Resolved 2026-12-04:** with the user's approval, Context7 was added to the **global** OpenCode config (`C:\Users\labuser\.config\opencode\opencode.json`, header `Bearer {env:CONTEXT7_API_KEY}`, no secret stored). `opencode mcp list` → `context7 connected`. A test `opencode run` with a free model resolved `/vercel/ai`. Claude subagents use the session's Context7 MCP (confirmed in the T01 brief). `npx ctx7@latest` remains the fallback |
| C-06 | ADR-001 §3.6 | How `useChat` starts an assistant turn without a user message is unresolved. Context7 (`ai@7.0.0` chatbot docs) shows `regenerate({ body })`, and `prepareSendMessagesRequest` receives `trigger` (`submit-user-message` / `regenerate-assistant-message`). Whether `regenerate` works with no prior assistant message is unverified | T13 spike starts from `regenerate({ body: { trigger: "analyze" } })`; gate G2 |
| C-07 | ADR-002 §4.4 / PRD AC-55 | Thresholds are placeholders; AC-55 requires tuned values | T23; until then the config is marked untuned |
| C-08 | ADR-002 §2 | The Decisions API is Alpha; the shape may change | T09 real capture first; gate G1 |
| C-09 | AGENTS.md "Do not read course-materials" vs PRD §8 | The app and scripts must read `course-materials/exercise-data/` at runtime | Briefs allow only `course-materials/exercise-data/**` (read-only), nothing else in `course-materials/` |
| C-10 | Upstream PR #2 / issues T01–T33 | A solved reference implementation of the same product exists on the trainer's repo | Not a requirement source (AGENTS.md: course examples are not conventions). Workers must not read or copy it |
| C-11 | Design guidelines | The brand reference is a real third-party site (diag.pl), with logo and font licences unverified **Resolved 2026-12-04 (user):** the brand is used **only for the local PoC**. Keep the tokens, logo and font as given. Do not publish, deploy or share screenshots outside the course. The QA reports repeat the licence caveat. Replacing the brand is required before any use beyond the PoC |
| C-12 | PRD AC-10 (10 MB upload) vs Next.js | Route-handler request size handling must be checked for 10 MB multipart bodies (Server Actions have a 1 MB default; route handlers are expected to be fine) | T14 integration test uploads a 9.9 MB file; if it fails, the orchestrator adjusts config and records it in ADR-004 |
| C-13 | ADR-005 §5.2 rows marked "any" / "e.g." | Order IDs are chosen when writing cases | T21 queries `lab.db` and records exact IDs; human gate G3 |
| C-14 | ADR-004 §6 step 2 | `--agents-md` creates `app/AGENTS.md`; T02 also writes it | T02 merges into the generated file (one owner) |
| C-15 | `npx skills add vercel/ai` (ADR-001 §2) | Modifies the committed `skills-lock.json` (a shared file) | Applied by the orchestrator in T02 and committed with it |
| C-16 | GitHub default repo | Without a default, `gh` targets upstream | T00 sets the default to the fork; every `gh` command in briefs includes `-R` |
| C-17 | ADR-004 §3.1 "Phase 2 flag" vs ADR-000 §7 | The flag has no mechanism and no env variable | `ENABLE_ANALYTICS` (default `false`), added to `.env.example` and to ADR-000 §7 by the orchestrator in T02 |
| C-18 | ADR-005 D-005-2 vs task order | E2E must run before committing pipeline/UI-flow tasks, but there is no UI before T20, so T15–T17 cannot run E2E | T15–T17 use real-model runtime request checks instead (§5.1); T20 writes the first smoke spec and E2E runs from then on. Estimated extra cost: a few E2E runs, logged in the ledger. **Accepted by the human at G0 (2026-12-04)** |
| C-19 | ADR-004 §6 `create-next-app@latest` vs ADR-000 D-000-1 (Next 16) | `@latest` may move to another major | T01 uses `create-next-app@16` and asserts `next` 16.x; ADR-004 updated in a separate `Docs:` commit |

| C-20 | ADR-004 §6 step 5 "AI Elements" vs vendor state (found in T01) | The `ai-elements` CLI is deprecated; the patterns now live in shadcn/ui docs as copy-in code, with renamed pieces (conversation → Chat, prompt-input → Prompt Input; no `response`/`loader` items) | Orchestrator proposes before T20: install the shadcn building blocks (`message-scroller`, `message`, `bubble`, `input-group`, `attachment`, `trace`, `code-block`) and copy the pattern code from the official shadcn docs. **Human confirms before T20**. **Confirmed by the human on 2026-12-04: shadcn building blocks.** |
| C-22 | ADR-002 §3.5 `knownIssueListed` rule (found in T05) | Nexon X15 Creator "Znane problemy" only says it is NOT affected by the X15 issue; the literal rule would mark it listed | T05 also treats "NIE jest objety" as not listed; ADR-002 §3.5 amended |
| C-23 | ADR-001 §3.6 trigger (T13, gate G2) | Clean mechanism confirmed in the installed SDK: `sendMessage(undefined, { body: { trigger } })` on an empty chat | ADR-001 §3.6 records it; T20 pins it with a unit test; no fallback |
| C-24 | Task ownership (orchestrator, 2026-12-04) | T02, T03 and T08 were executed by the orchestrator directly (context already loaded; faster than briefing), allowed by §3 escalation/sequential fallback | Recorded here; T08 matrix reviewed line by line as planned |
| C-21 | Generator default `cacheComponents: true` (found in T01) | Would prerender DB-reading GET route handlers at build time | Turned off in T01 and recorded in ADR-004 §6 |

There are no contradictions between the PRD (as updated on 2026-12-04) and ADRs 000–005 that block a task. C-04, C-05, C-11 and C-18 are resolved. The others have a resolution above.

### 10.1 Independent review (2026-12-04)

A fresh Opus subagent reviewed this draft without the orchestrator's context. The orchestrator checked all 14 findings against the cited documents. All 14 were confirmed and folded in:
- §5.1 (scoped verification, runtime checks, captures, re-recording);
- T03 (all shared types), T06 (full repository, list query, startup hook);
- T14/T15 (captures, injection points), T17 (case-service file);
- AC/TAC coverage in T11, T12, T14, T16, T19, T20, T22, T24, T30, T33;
- the corrected fallback slice and critical path;
- C-17 to C-19, gate G0a, the budget scope, staging rules and T35 approval.

---

## 11. First bounded task (after approval)

**T00:**
- commit this plan (`Docs: add implementation plan for Decision Copilot`);
- run `gh repo set-default czuczumcz/jsystems-claude-code-2026-12`;
- create the ignored `docs/.agent-briefs/logs/`.

Then the T01 brief is compiled and dispatched to one Sonnet 5.5 subagent. Nothing else runs in parallel with T01, because it owns the lockfile.
