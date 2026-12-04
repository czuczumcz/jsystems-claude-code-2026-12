# ADR-004: Frontend — Next.js Initialization, Pages, Chat UI and Side Panel

**Date:** 2026-12-03
**Status:** Accepted
**Relates to:** `docs/ADR/000-main-architecture.md`

---

## 1. Scope

Covers:
- initializing the Next.js project from the empty `app/` folder;
- UI libraries;
- pages and components;
- client state;
- how chat components connect to the backend routes and AI SDK streams;
- styling from the brand reference.

Does not cover:
- server logic (ADR-001 to ADR-003);
- test details (ADR-005).

---

## 2. Technology Documentation References

| Library | Context7 ID or official docs | Used for |
|---|---|---|
| Next.js 16 | `/vercel/next.js` · https://nextjs.org/docs/app/api-reference/cli/create-next-app | Init, App Router, server components, route handlers |
| AI SDK UI (`@ai-sdk/react` 4.x) | `/vercel/ai` (docs/04-ai-sdk-ui) | `useChat`, `DefaultChatTransport`, `UIMessage.parts`, `onData` |
| shadcn/ui | https://ui.shadcn.com/docs | Primitive components (copied into repo) |
| AI Elements patterns (in shadcn/ui) | https://ui.shadcn.com/docs/ai-elements | Chat/Conversation, Message, Response (Markdown), Prompt Input, Tool, Loader |
| assistant-ui | https://www.assistant-ui.com/docs | Evaluated, rejected (D-004-2) |
| Tailwind CSS 4 | https://tailwindcss.com/docs | Styling, theme tokens |
| react-hook-form + zod resolver | https://react-hook-form.com/docs | Case form state and validation |
| Brand reference | `docs/design-guidelines.md`, `assets/design-tokens.json`, `assets/homepage.png`, `assets/fonts/aspektafont/` | Colors, typography, buttons, logo |

Versions checked on 2026-12-03: `next@16.5.0` and `create-next-app@16.5.0`. On elements.ai-sdk.dev, AI Elements is announced as moving into shadcn/ui, with the standalone project deprecated at the end of November 2026. Install from the shadcn/ui AI Elements docs, not from the old registry.

---

## 3. Component Design

### 3.1 Pages (App Router, `app/src/app/`)

| Route | Type | Content |
|---|---|---|
| `/` | server | redirect to `/cases/new` |
| `/cases/new` | server shell + client form | `CaseForm` (PRD §9.1) |
| `/cases/[id]` | server (loads case view from repository) + client workspace | `CaseWorkspace`: Chat + SidePanel + DecisionBar (PRD §9.2) |
| `/cases` | server | `CaseTable` (PRD §9.3), newest first, cursor pagination 50 |
| `/analytics` (P2) | client | `AnalyticsChat` (PRD §9.4) |
| `/analytics/overrides` (P2) | server + client period picker | `OverrideStats` (PRD §9.5) |

A shared `layout.tsx` contains:
- the header with the logo (`assets/logo.svg`, copied into `public/`);
- the navigation ("Nowa sprawa", "Sprawy"; "Analityka" only when the Phase 2 flag is on);
- the business-date indicator "Data biznesowa: YYYY-MM-DD", read from server config (AC-58).

`<html lang="pl">`.

### 3.2 Case form (`components/form/CaseForm`, client)

- **State:** react-hook-form with a zod resolver, using the shared schema (`shared/schemas/case-form`). The server uses the same schema, so the error messages are identical (AC-03, AC-04).
- **Fields and behaviour:**
  - **Case type:** a two-option toggle group. Changing it resets the reason category and filters the options (AC-02).
  - **Order number:** on blur or "Wczytaj", call `GET /api/orders/{id}`:
    - 404 → field error "Nie znaleziono zamówienia o numerze {n}" and submit blocked (AC-08);
    - success → `OrderSummary` box with the date, status (warning for cancelled/pending), item rows to pick from and the customer history line (AC-09).
  - **Picking an item:** fills category, model name and purchase date (AC-06). The pristine order values are kept in state.
  - **Mismatch warning:** a shared pure function compares the form values with the picked order item. Any difference shows the warning box with both values (AC-07). The server recomputes it authoritatively.
  - **Image:**
    - a drop zone or file picker, one file;
    - a client pre-check of size (≤ 10 MB) and magic bytes (JPEG `FF D8 FF`, PNG `89 50 4E 47`, WebP `RIFF....WEBP`), with the PRD error messages (AC-10);
    - a thumbnail via an object URL and "Zmień zdjęcie" (AC-11).

    The server check is authoritative.
- **Submit:**
  - `submissionId` is generated once per form instance (`crypto.randomUUID()`).
  - The button is disabled while the request is in flight (AC-12).
  - The request is `multipart/form-data` to `POST /api/cases`.
  - On 201/200 → `router.push('/cases/{caseId}')`.
  - On 400 → field errors mapped back into the form.
  - On 413/415 → image field error.
  - On a network error → a page-level alert, with the form data kept.

### 3.3 Case workspace (`components/case/CaseWorkspace`, client)

**Props from the server page:**
- case view (form data, steps, current proposal, final decision, warnings);
- stored `UIMessage[]`;
- `analysisStatus`.

**`useChat` setup:**
- `id = caseId` and `messages = stored messages`;
- `transport = DefaultChatTransport` with `api: /api/cases/{id}/chat`;
- `prepareSendMessagesRequest` builds the body:
  - `{ trigger: "message", message: lastMessage }` for user turns;
  - `{ trigger }` for analyze/retry. The exact v7 trigger mechanism is described in ADR-001 §3.6.

**Starting the analysis:**
- **Status `pending`:** trigger `analyze` once on mount. A ref guard covers the React StrictMode double effect; the server's 409 is the real guard.
- **Status `running`** (e.g. a reload during analysis): show the progress block from the stored `data-progress` state, and poll `GET /api/cases/{id}` every 2 s until the status is no longer `running`. Then call `router.refresh()`.

**Panel state:**
- initial value from the server case view;
- updated live by the `onData` callback when a `data-panel` part arrives;
- after `POST …/decision` succeeds, the page calls `router.refresh()`.

**Input lock:** the input is disabled while `status` is `submitted`/`streaming` (AC-39) and when a final decision exists (AC-48).

### 3.4 Rendering `UIMessage.parts`

| Part type | Component | Notes |
|---|---|---|
| `text` (assistant) | AI Elements `Response` (Markdown, streaming-safe) | First message and chat replies |
| `text` (user) | AI Elements `Message` (user variant) | |
| `data-progress` | `PipelineProgress` | Four steps: Analiza zdjęcia → Reguły → Model Jev → Propozycja agenta, each waiting/running/done/unavailable. This replaces the PRD's "progress view instead of the form" (D-000-2) |
| `data-panel` | not rendered in the chat | Feeds `SidePanel` |
| `data-error` | `Alert` + "Ponów analizę" button | Sends `trigger: "retry"` (PRD 4.8) |
| `tool-lookupOrder` / `tool-customerHistory` / `tool-searchProductCards` | `ToolLine` (AI Elements `Tool`, collapsed, muted) | Polish label map, e.g. "Sprawdzono historię reklamacji klienta". Spinner while `input-streaming`/`input-available` |
| `tool-proposeRevision` | `ToolLine` | "Zaproponowano zmianę decyzji" / "Zmiana odrzucona: {reason}" |
| `reasoning` | hidden | Reasoning is not shown to support agents |

### 3.5 Side panel (`components/case/SidePanel`)

Sections in PRD §9.2 order:

- **Decyzja:** current proposal label, plus "Zmieniono w czacie" when `source = chat`, plus the final decision and source.
- **Reguły:** one row per rule result with a pass/fail/n.a. icon and value.
- **Model Jev:** four rows. Each shows:
  - the value;
  - the probability as a percentage, with a bar and a threshold marker;
  - a highlighted style below the threshold;
  - "Niedostępne" when the step failed (AC-38, AC-45).
- **Routing:** label + Polish reasons.
- **Zdjęcie:** thumbnail from `/api/cases/{id}/image`, which opens a dialog with the larger view, plus `summaryPl` and key fields.
- **Ostrzeżenia:** mismatches, "Brak weryfikacji zamówienia", "Opis zawiera polecenia dla systemu".
- **Dane sprawy:** form values.

All labels come from `shared/labels`. No English enum value reaches the UI (AC-57).

### 3.6 Decision bar and override dialog

- **Buttons:**
  - routing `auto` → "Zatwierdź";
  - routing `human` / `ask_info` → "Zatwierdź mimo oznaczenia", with the routing reason shown next to it (PRD 4.7);
  - always "Zmień decyzję".
- **"Zatwierdź":** POST `{ action: "confirm" }`. It is disabled when no proposal exists (agent failure).
- **Override dialog:** a radio group with the three Polish decisions and a reason textarea with a live counter. "Zapisz decyzję" stays disabled until the trimmed reason has ≥ 10 characters. POST `{ action: "override", decision, reason }`.
- **Locked state:** the bar is replaced by "Decyzja końcowa: {label} · źródło: {AI|człowiek} · powód: …".

### 3.7 Analytics chat (Phase 2)

- `useChat` against `/api/analytics/chat`; the session ID is created on the first visit.
- `tool-runSql` output renders as a `ResultTable`: the column headers, a row count and "wynik obcięty do 200 wierszy" when `truncated`. A "Pokaż SQL" toggle shows the executed SQL in a code block (AC-62).
- Example question chips appear while the chat is empty.

### 3.8 Styling

- Tailwind 4 theme variables are generated from `assets/design-tokens.json`:
  - `brand.primary` `#C7431C` for primary buttons, links and errors;
  - `brand.dark` `#004D44` for success;
  - text `#262626`;
  - borders `#E4E4E5`.
- **Font:** Aspekta 400/600/800, loaded with `next/font/local` from `assets/fonts/aspektafont/` (copied into `app/src/fonts/`), with fallback Arial and sans-serif. The font licence must be checked (design-guidelines note).
- **Buttons:**
  - primary: pill, radius 32 px, height 42 px, 16 px/600;
  - secondary: white with a 2 px brand border.

  Implemented as shadcn `Button` variants.
- The layout targets ≥ 1280 px (PRD §8). The workspace is a two-column grid at 2/3 and 1/3.

---

## 4. Data Structures (client)

| Structure | Source | Content |
|---|---|---|
| `CaseFormValues` | shared zod schema | form fields + `submissionId` + picked `orderItem` |
| `OrderSnapshotDTO` | `GET /api/orders/{id}` | order date, status, items, customer history counts |
| `CaseViewDTO` | server page / `GET /api/cases/{id}` | form data, `analysisStatus`, rule results, Jev answers (+ thresholds), image summary, current proposal, final decision, warnings |
| `PanelState` | `CaseViewDTO`, then `data-panel` parts | what the side panel renders |
| `CaseUIMessage` | AI SDK `UIMessage` typed with our data-part schemas (`progress`, `panel`, `error`) and tool types | chat rendering |

---

## 5. Interface Contracts

The client consumes the endpoints in ADR-000 §6. Rules:
- The client never calls OpenRouter.
- The client never sends history to the chat route.
- The client never computes rule results. It only shows them; the mismatch warning is a convenience and the server recomputes it.

---

## 6. Project Initialization (empty `app/` → working scaffold)

Run in PowerShell 7 from the repository root. Verify every flag with `npx create-next-app@16 --help` before running (AGENTS.md: tool help first). The major is pinned to 16 (D-000-1); `@latest` could move to another major.

**As executed (T01, 2026-12-04):** next 16.5.0, ai 7.1.0, @ai-sdk/react 4.0.195, @openrouter/ai-sdk-provider 3.1.0, zod 4.6.7. Deviations from the steps below:
- `@types/node@^24` added (the generator's `^20` conflicts with vitest 5, which needs `^22 || >=24`; Node is 24).
- `@playwright/cli` added as a dev dependency for manual QA (AGENTS.md).
- The generator turned on `cacheComponents` and `partialPrefetching`. Both are **off**: with Cache Components, GET route handlers that read SQLite without runtime data would be prerendered at build time.
- shadcn 4.24 `init` uses the `base-nova` style on `@base-ui/react` (not Radix), the `cn` package (shadcn-ui/cn) instead of `clsx` + `tailwind-merge`, and adds `shadcn` as a dependency. Accepted as the current vendor default.
- AI Elements: the `ai-elements` CLI is deprecated and the patterns moved into shadcn/ui docs as copy-in code. Not installed in T01; the choice is made before T20.
- `eslint-config-next@16.5.0` plugins declare peer `eslint ^9` while the generator installs eslint 10: npm prints peer warnings; lint and build pass.

1. **Prepare the folder.** `app/` currently contains only `README.md`. create-next-app refuses a folder with conflicting files, so move `app/README.md` aside temporarily, run the generator, then merge the course checklist back into the generated `app/README.md`.
2. **Generate:**

   `npx create-next-app@latest app --ts --app --tailwind --eslint --src-dir --import-alias "@/*" --use-npm`

   - Add `--agents-md` if `--help` lists it, to get `app/AGENTS.md` for stack-specific rules. Keep it short and nested: stack commands, AI SDK v7 naming, the database write rule.
   - Turbopack is the default.
   - Do not add `--empty` (the default page is replaced in step 6 anyway).
3. **TypeScript:** in `tsconfig.json` keep `"strict": true` and add `"noUncheckedIndexedAccess": true` and `"noImplicitOverride": true`.
4. **Runtime dependencies** (`npm install`):
   - `ai`, `@ai-sdk/react`, `@openrouter/ai-sdk-provider`, `zod`;
   - `sharp`, `server-only`;
   - `react-hook-form`, `@hookform/resolvers`.

   Then check that `npm ls ai @openrouter/ai-sdk-provider` shows AI SDK 7.x and provider 3.x.

   **Dev dependencies:** `vitest`, `@vitest/coverage-v8`, `@testing-library/react`, `@testing-library/dom`, `jsdom`, `@playwright/test`, `@playwright/cli`, `@types/node@^24`. Install the AI SDK coding skill: `npx skills add vercel/ai`.
5. **shadcn/ui:**
   - `npx shadcn@latest init`;
   - add the primitives: button, input, textarea, label, select, toggle-group, radio-group, dialog, card, table, badge, progress, skeleton, alert, tooltip, sonner;
   - add the AI Elements chat patterns following https://ui.shadcn.com/docs/ai-elements: conversation/chat, message, response, prompt-input, tool, loader.

   Use `npx` (not `pnpm dlx`), because npm is the package manager.
6. **Replace the default page.** Add the layout, theme tokens and font (§3.8), and remove the Next.js demo assets.
7. **`next.config`:**
   - `sharp` is already on Next's automatic `serverExternalPackages` list, so no change is needed for it;
   - `node:sqlite` is a Node built-in, external by default in server bundles. Confirm with `npm run build` that no "Module not found: node:sqlite" error appears;
   - do not enable the Edge runtime anywhere.
8. **Scripts** in `package.json`:
   - `dev`, `build`, `start`, `lint`;
   - `typecheck` (`tsc --noEmit`);
   - `test` (Vitest unit + integration), `test:e2e` (Playwright);
   - `db:seed`, `db:migrate`, `db:setup`, `db:reset`, `db:explain`;
   - `eval`, `eval:tune`.
9. **Files and folders:**
   - add `app/data/` to `.gitignore`;
   - update the root `.env.example` with the variables in ADR-000 §7;
   - create `app/config/decision-config.json` and `app/config/kb-metadata.json`.
10. **Verify:** run `npm run lint`, `npm run typecheck` and `npm run build`, then `npm run dev` and open http://localhost:3000. Record each check separately (AGENTS.md).

---

## 7. Technical Decisions

### D-004-1 shadcn/ui + AI Elements patterns for the chat UI
**Status:** Accepted · **Date:** 2026-12-03
**Context:** We need streaming-ready chat components that render AI SDK `UIMessage.parts` (text, tool, custom data parts) next to a custom side panel and decision bar.
**Decision:** shadcn/ui primitives + the AI Elements patterns (now distributed through shadcn/ui), copied into `components/ui` and `components/ai-elements` and driven directly by `useChat`.
**Rejected alternatives:**
- **assistant-ui** (`@assistant-ui/ai-sdk` for AI SDK 7, `useChatRuntime`): a full runtime and state layer over `useChat`, with Thread, Composer, branching and attachments. It is powerful, but it adds a second state model between our persisted messages, custom data parts and the side panel. We need none of branching, edit or multi-thread.
- Hand-built components only: more work for scrolling, Markdown streaming and tool display.

**Consequences:** (+) we own the code; parts render one-to-one; brand styling through Tailwind variables. (−) The copied components are our maintenance burden. The AI Elements move into shadcn means following the new docs location.
**Review trigger:** A need for thread branching, message editing or multiple chats per case.

### D-004-2 Server components load, client components stream
**Status:** Accepted · **Date:** 2026-12-03
**Context:** A case page must render the stored state after a reload (AC-48, AC-51), and then stream new content.
**Decision:** The page (server component) reads the case view and messages from repositories and passes them as props. `CaseWorkspace` (client) takes over with `useChat`. Mutations use route handlers, not Server Actions, so the same contracts serve the UI, tests and E2E.
**Rejected alternatives:**
- Client-only fetching: a loading flash and duplicated loading logic.
- Server Actions for decisions: harder to call from Playwright and integration tests, and the default 1 MB body limit is irrelevant but confusing next to uploads.

**Consequences:** (+) correct state on reload; one HTTP contract. (−) `router.refresh()` is needed after a decision.
**Review trigger:** None for the PoC.

### D-004-3 Progress shown on the case screen
**Status:** Accepted · **Date:** 2026-12-03
**Context:** With D-000-2 the pipeline runs after navigation to the case screen. PRD §9.1 and §9.2 were updated on 2026-12-04 to match.
**Decision:** The progress block appears as the first element of the case chat (`data-progress`) and becomes part of the first assistant message. The four steps and their states are as the PRD describes.
**Rejected alternatives:** Keep the user on the form page until the analysis ends: contradicts the create-then-stream decision.
**Consequences:** (+) progress and result share one screen. (−) The user waits on the case screen, not on the form.
**Review trigger:** UX feedback during manual QA.

---

## 8. Diagrams

### Component diagram

```mermaid
flowchart TD
    L[layout.tsx: Header, Nav, BusinessDate] --> NEW["/cases/new"]
    L --> CASE["/cases/id"]
    L --> LIST["/cases"]
    L --> AN["/analytics P2"]
    NEW --> CF[CaseForm]
    CF --> OS[OrderSummary + item picker]
    CF --> MW[MismatchWarning]
    CF --> IU[ImageUpload + thumbnail]
    CASE --> CW[CaseWorkspace useChat]
    CW --> CONV[Conversation - AI Elements]
    CONV --> MSG[Message + Response markdown]
    CONV --> PP[PipelineProgress data-progress]
    CONV --> TLN[ToolLine tool-* parts]
    CONV --> ERR[Alert data-error + Ponów analizę]
    CW --> PI[PromptInput - disabled when streaming or locked]
    CW --> SP[SidePanel: Decyzja, Reguły, Model Jev, Routing, Zdjęcie, Ostrzeżenia, Dane]
    CW --> DB[DecisionBar + OverrideDialog]
    LIST --> CT[CaseTable]
    AN --> AC[AnalyticsChat + ResultTable + Pokaż SQL]
```

### Sequence: form to case screen (client view)

```mermaid
sequenceDiagram
    autonumber
    actor U as Support agent
    participant CF as CaseForm
    participant API as Route handlers
    participant PG as /cases/[id] server page
    participant CW as CaseWorkspace (useChat)
    U->>CF: order number (blur)
    CF->>API: GET /api/orders/4868
    API-->>CF: order + items + history
    U->>CF: pick item, fill reason, add image
    CF->>CF: zod + magic-bytes pre-check
    U->>CF: Analizuj sprawę
    CF->>API: POST /api/cases (multipart, submissionId)
    API-->>CF: 201 { caseId }
    CF->>PG: router.push
    PG->>PG: load case view + messages (repository)
    PG-->>CW: props (status pending)
    CW->>API: chat trigger analyze (stream)
    API-->>CW: data-progress updates
    API-->>CW: data-panel -> onData -> SidePanel
    API-->>CW: text deltas -> Response
    U->>CW: Zmień decyzję -> reason -> Zapisz
    CW->>API: POST /api/cases/{id}/decision override
    API-->>CW: 200
    CW->>PG: router.refresh -> locked state
```

---

## 9. Testing Strategy

### Test scenarios for this area

| Scenario | Type | Input | Expected output | Edge cases |
|---|---|---|---|---|
| Form validation messages | Unit (RTL) | complaint with empty description; future date | "Opis jest wymagany dla reklamacji"; "Data zakupu nie może być późniejsza niż …"; no request sent | whitespace-only description |
| Reason list by type | Unit | toggle type | 6 complaint / 3 return options, Polish labels | switching resets the selected reason |
| Order load | Unit (fetch mocked) | 404; success with 2 items | error text, submit disabled; item list shown | cancelled order shows a status warning |
| Mismatch | Unit | change purchase date after the pick | warning lists "Data zakupu: formularz …, zamówienie …" | reverting removes the warning |
| Image pre-check | Unit | 11 MB file; GIF; JPEG named `.png` | size error; format error; accepted | — |
| Double submit | Unit | double click | one request | — |
| Parts rendering | Unit | message fixtures with each part type | correct component per part; `data-panel` not rendered in chat; reasoning hidden | unknown part type ignored |
| Panel thresholds | Unit | Jev answers above/below thresholds | percentages and highlight correct; "Niedostępne" when failed | probability exactly at threshold → not highlighted |
| Decision bar | Unit | routing auto / human; no proposal | button labels per PRD 4.7; confirm disabled without proposal | override reason 9 chars → save disabled |
| Locked case | E2E | after confirm, reload | no buttons, input disabled | — |

### Technical acceptance criteria

- TAC-004-01: `npm run build` succeeds with no warnings about `node:sqlite`, `sharp` or client-bundled server modules.
- TAC-004-02: No English enum value (`accept`, `reject`, `partial_refund`, `auto`, `human`, `ask_info`, `complaint`, `return`) appears as visible text on any page during the E2E runs (assertion on page text).
- TAC-004-03: The client bundle contains no import of `server/` modules (Next's `server-only` guard; the build fails otherwise).
- TAC-004-04: Manual QA screenshots of `/cases/new`, `/cases/[id]` (streaming, finished, locked) and `/cases` are compared with `assets/homepage.png` and the design tokens (primary button colour, pill radius, Aspekta font) and attached to the task summary.
