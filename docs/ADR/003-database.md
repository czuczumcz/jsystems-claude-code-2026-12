# ADR-003: Database — SQLite, Seed, Schema, Read-only Access and Analytics Guardrails

**Date:** 2026-12-03
**Status:** Accepted
**Relates to:** `docs/ADR/000-main-architecture.md`

---

## 1. Scope

Covers:
- the SQLite driver;
- data files and the seed;
- migrations;
- the schema of the application's own tables;
- connection roles and read-only enforcement;
- indexes, with query-plan evidence;
- the Phase 2 analytics design: text-to-SQL, the SQL guard, the runner process, the audit log and override statistics.

Does not cover:
- the decision logic (ADR-002);
- the chat tool definitions (ADR-001).

---

## 2. Technology Documentation References

| Library | Context7 ID or official docs | Used for |
|---|---|---|
| Node.js `node:sqlite` (`DatabaseSync`, `StatementSync`, `setAuthorizer`, `constants`) | https://nodejs.org/api/sqlite.html | All database access |
| SQLite language | https://sqlite.org/lang.html | DDL, SELECT |
| SQLite EXPLAIN QUERY PLAN | https://sqlite.org/eqp.html | Index verification |
| SQLite authorizer action codes | https://sqlite.org/c3ref/c_alter_table.html | Read-only authorizer |
| SQLite WAL | https://sqlite.org/wal.html | Concurrent reader + writer |
| Node.js `child_process` | https://nodejs.org/api/child_process.html | Analytics runner with kill-on-timeout |
| Exercise data | `course-materials/exercise-data/README.md`, `schema.sql`, `load-sqlite.mjs` | Source data and loader |

---

## 3. Component Design

### 3.1 Data files

All files live in `DATA_DIR` (default `app/data/`). The whole folder is gitignored; the root `.gitignore` already ignores `*.db`, and `app/data/` is added explicitly.

| File | Content | Written by | Lifetime |
|---|---|---|---|
| `lab.db` | Source data: products, customers, orders, order_items, complaints, plus indexes | `npm run db:seed` only | Recreated from CSVs at any time |
| `app.db` | Application tables (§4) | `CaseRepository` / `AnalyticsLogRepository` through the writer connection | Permanent ("the app starts producing its own data") |
| `uploads/{caseId}.jpg` | Compressed case images | case-service | Permanent, deleted only with `db:reset` |

The two database files are kept separate because `load-sqlite.mjs` **deletes and recreates `lab.db`**. Reseeding the source data must never wipe the cases.

### 3.2 Connection roles (`server/db/connections`)

The connections are opened lazily, once per server process.

| Role | Opens | Options | Used by |
|---|---|---|---|
| **writer** | `app.db` | read-write; `PRAGMA journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000` | `CaseRepository`, `AnalyticsLogRepository`, migration runner. **No other module may import it** (enforced by an ESLint `no-restricted-imports` rule) |
| **reader** | `lab.db` with `readOnly: true`, then `ATTACH app.db AS app` | read-only for both (verified: attached databases inherit read-only); after ATTACH, `setAuthorizer` allows only `SQLITE_SELECT`, `SQLITE_READ`, `SQLITE_FUNCTION` | `OrderReadRepository`, chat tools, pipeline lookups, case list/history reads |
| **analytics runner** (P2) | same as reader, in a separate child process | same + row limit + kill on timeout | analytics SQL tool only |

The agent tools never receive raw SQL. They call `OrderReadRepository` methods that use prepared, parameterized statements on the reader connection.

### 3.3 Seed (`npm run db:seed`)

1. Refuse to run if the dev server holds the database. The script checks for a lock file `DATA_DIR/.server.lock` written by the server at startup.
2. Run the **existing loader unchanged**: `node ../course-materials/exercise-data/load-sqlite.mjs` with the working directory set to `DATA_DIR`. It creates `lab.db` there.
3. Open `lab.db` read-write once and apply `app/db/lab-indexes.sql` (§6), then `ANALYZE`.
4. Verify the row counts (60 / 800 / 5042 / 6880 / 435) and fail loudly if they differ.

`npm run db:setup` runs `db:seed` and then `db:migrate`. `npm run db:reset` deletes `app.db` and `uploads/`, then runs setup. It asks for confirmation unless `--yes` is given.

### 3.4 Migrations (`npm run db:migrate`)

- Plain numbered SQL files in `app/db/migrations/`, named `0001_init.sql`, `0002_…sql`, and so on.
- A minimal runner (`server/db/migrate`) applies pending files in order, each in its own transaction. It records `version`, `name`, a SHA-256 `checksum` and `applied_at` in `schema_migrations`.
- An applied file whose checksum has changed stops the runner with an error. Migrations are append-only.
- The writer connection runs pending migrations automatically when it is first opened, so `npm run dev` on a fresh checkout works after `db:seed`. `db:migrate` exists for explicit runs and CI.

No ORM and no migration library. The schema is small, and `node:sqlite` is synchronous and typed through our repository layer.

### 3.5 Repositories

| Repository | Connection | Methods (conceptual) |
|---|---|---|
| `OrderReadRepository` | reader | `getOrderSnapshot(orderId)`, `getCustomerHistory(customerId)`, `resolveProductByName(name)`, `listCategories()` |
| `CaseRepository` | writer (+ reader for list views) | `createCase` (idempotent on `submission_id`), `claimAnalysis(caseId, fromStatuses)` (conditional UPDATE), `saveStep`, `saveProposal`, `saveMessages`, `saveFinalDecision` (fails if one exists), `getCaseView`, `listCases` |
| `AnalyticsLogRepository` (P2) | writer | `logQuery`, `saveAnalyticsMessages` |
| `AnalyticsReadRepository` (P2) | reader | predefined override-statistics queries |

---

## 4. Data Structures — `app.db` schema

Types are SQLite types. Timestamps are ISO-8601 UTC text. Business dates are `YYYY-MM-DD` text. JSON columns hold zod-validated objects. Columns that analytics needs are kept as plain columns, not only inside JSON.

### `schema_migrations`
`version` INTEGER PK · `name` TEXT · `checksum` TEXT · `applied_at` TEXT

### `cases`

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `submission_id` | TEXT UNIQUE NOT NULL | client UUID, idempotency (AC-12) |
| `created_at`, `updated_at` | TEXT | |
| `business_date` | TEXT NOT NULL | business date used |
| `case_type` | TEXT NOT NULL | `complaint` / `return` (CHECK) |
| `order_id` | INTEGER NULL | source order ID (no FK across files) |
| `customer_id` | INTEGER NULL | from the order |
| `product_id` | INTEGER NULL | order item or resolved by name |
| `category` | TEXT NOT NULL | form value |
| `model_name` | TEXT NOT NULL | form value |
| `form_purchase_date` | TEXT NOT NULL | form value |
| `effective_purchase_date` | TEXT NOT NULL | used by the rules |
| `reason_category` | TEXT NOT NULL | CHECK against the 9 values |
| `description` | TEXT NOT NULL DEFAULT '' | |
| `image_path` | TEXT NOT NULL | relative to `DATA_DIR` |
| `image_sha256` | TEXT NOT NULL | |
| `image_original_type` | TEXT NOT NULL | detected `jpeg`/`png`/`webp` |
| `image_original_bytes` | INTEGER NOT NULL | |
| `image_width`, `image_height`, `image_bytes` | INTEGER NOT NULL | after compression |
| `analysis_status` | TEXT NOT NULL | `pending` / `running` / `done` / `done_with_failures` / `failed` |
| `warnings_json` | TEXT NOT NULL | mismatches, injection note |

Indexes: `idx_cases_created(created_at DESC)`, `idx_cases_customer(customer_id)`, `idx_cases_product(product_id)`.

### `case_steps`

| Column | Type | Notes |
|---|---|---|
| `case_id` | TEXT FK → cases | |
| `step` | TEXT | `image` / `rules` / `jev` / `agent` |
| `attempt` | INTEGER | starts at 1; a retry adds a row |
| `status` | TEXT | `ok` / `failed` / `skipped` |
| `started_at`, `finished_at` | TEXT | |
| `model_id`, `model_snapshot`, `prompt_version` | TEXT NULL | |
| `request_json` | TEXT NULL | Jev request body; LLM requests store only metadata (no image bytes) |
| `output_json` | TEXT NULL | `ImageAnalysis`, `RuleResults`, `JevAnswers` + thresholds, or raw agent `Proposal` |
| `error_code`, `error_message` | TEXT NULL | |
| `usage_json` | TEXT NULL | tokens, cost |

PK: (`case_id`, `step`, `attempt`). The latest attempt per step is the current one.

### `case_proposals`

| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK | |
| `case_id` | TEXT FK | |
| `seq` | INTEGER | 1 = initial; UNIQUE(`case_id`, `seq`) |
| `source` | TEXT | `pipeline` / `chat` |
| `decision` | TEXT | `accept` / `reject` / `partial_refund` |
| `routing` | TEXT | `auto` / `human` / `ask_info` |
| `routing_reasons_json` | TEXT | |
| `hard_rule_override` | TEXT NULL | |
| `conflict` | INTEGER | 0/1 |
| `cited_rules_json`, `known_issue_json` | TEXT | |
| `proposal_json` | TEXT | full `FinalizedProposal` |
| `created_at` | TEXT | |

The current proposal is the one with the highest `seq`.

### `chat_messages`
`case_id` TEXT FK · `seq` INTEGER · `message_id` TEXT · `role` TEXT · `parts_json` TEXT (`UIMessage.parts`) · `metadata_json` TEXT NULL · `created_at` TEXT. PK (`case_id`, `seq`); UNIQUE(`case_id`, `message_id`).

### `case_decisions`
`case_id` TEXT **PK** FK (one decision per case = lock) · `final_decision` TEXT · `decision_source` TEXT (`ai`/`human`, CHECK) · `override_reason` TEXT NULL (CHECK: required and ≥ 10 chars when the source is `human`) · `proposal_id` INTEGER NULL FK · `decided_at` TEXT.

### Phase 2 tables
- `analytics_sessions`: `id` TEXT PK, `created_at`.
- `analytics_messages`: same shape as `chat_messages`, keyed by `session_id`.
- `analytics_query_log`:
  - `id` INTEGER PK, `session_id` TEXT FK, `created_at`, `attempt` INTEGER (1–3);
  - `sql_text` TEXT, `status` TEXT (`executed` / `rejected` / `error` / `timeout`), `reject_reason` TEXT NULL, `error_message` TEXT NULL;
  - `row_count` INTEGER NULL, `truncated` INTEGER, `duration_ms` INTEGER.
  - Index `(session_id, created_at)`.

The query log is append-only; there is no update or delete method.

### Decision value mapping
Source `complaints.decision` uses `accepted` / `rejected` / `partial refund`. The app uses `accept` / `reject` / `partial_refund`. The analytics schema description gives the model both vocabularies, so a "how many accepted" question is answered over both sources correctly.

---

## 5. Interface Contracts

| Interface | Input | Output | Errors |
|---|---|---|---|
| `getOrderSnapshot(orderId)` | integer | order + items + customer ID, or null | — |
| `getCustomerHistory(customerId)` | integer | counts by type, reason categories, rows (max 50) from `complaints` ⋈ `orders` + `app.cases` ⋈ `app.case_decisions` | — |
| `createCase(input)` | validated case + image metadata | `{ caseId, created: boolean }` | unique violation on `submission_id` → returns the existing ID |
| `claimAnalysis(caseId, from)` | ID + allowed statuses | true if claimed | false → route returns 409 |
| `saveFinalDecision(caseId, …)` | decision payload | ok | `CASE_LOCKED` when a row exists |
| `runAnalyticsQuery(sessionId, sql, attempt)` (P2) | SQL text | `{ columns, rows, rowCount, truncated, durationMs }` | `REJECTED(reason)`, `SQL_ERROR(message)`, `TIMEOUT`, `RETRY_LIMIT` |

---

## 6. Indexes — evidence

`schema.sql` deliberately has no indexes. Measurements were taken on 2026-12-03 on this VM (Node 24.22.1, built-in SQLite) with `lab.db` built by the loader. Times are the average of 200 runs, including statement preparation. The data is small, so absolute gains are small; the plans show the full scans that would grow with the data.

| Query (agent lookup / analytics) | Plan before | Plan after | ms before → after |
|---|---|---|---|
| Items of an order (`order_items WHERE order_id = ?`) | `SCAN order_items` | `SEARCH order_items USING INDEX idx_order_items_order (order_id=?)` | 1.25 → 0.38 |
| Orders of a customer (`orders WHERE customer_id = ?`) | `SCAN orders` | `SEARCH orders USING INDEX idx_orders_customer (customer_id=?)` | 1.08 → 0.48 |
| Complaints of a customer (`complaints ⋈ orders WHERE o.customer_id = ?`) | `SCAN c` · `SEARCH o USING INTEGER PRIMARY KEY` | `SEARCH o USING COVERING INDEX idx_orders_customer` · `SEARCH c USING INDEX idx_complaints_order` | 0.81 → 0.65 |
| Supplier trend by month since a date | `SCAN c` · temp B-tree GROUP BY | `SEARCH c USING INDEX idx_complaints_created (created_at>?)` · temp B-tree | 1.12 → 0.99 |
| Returns of one product in a quarter | `SCAN c` · temp B-tree | `SEARCH c USING INDEX idx_complaints_product_type_created (product_id=? AND type=? AND created_at>? AND created_at<?)` | 0.40 → 0.58* |

\*With only 435 complaints, the index lookup costs about the same as a scan. The index is kept because the plan scales with complaint volume, and the app adds complaints over time.

`app/db/lab-indexes.sql` contains:
- `idx_order_items_order(order_id)`
- `idx_orders_customer(customer_id)`
- `idx_complaints_order(order_id)`
- `idx_complaints_product_type_created(product_id, type, created_at)`
- `idx_complaints_created(created_at)`

followed by `ANALYZE`.

The implementing agent must reproduce this table with a script (`npm run db:explain`) that prints `EXPLAIN QUERY PLAN` for the queries above, both before (on a fresh unindexed copy) and after. The output goes into the task summary.

---

## 7. Phase 2 — Analytics design

### 7.1 Text-to-SQL vs predefined queries

**Recommendation: guarded text-to-SQL** (user decision) for the manager's free questions, plus **predefined parameterized queries** for the override-statistics view. Override statistics is a fixed report and needs no model.

Risks of text-to-SQL and their mitigations:

| Risk | Mitigation |
|---|---|
| Destructive or schema-changing SQL | read-only connection; authorizer allows only SELECT/READ/FUNCTION; static guard rejects non-SELECT; files opened read-only |
| Stacked statements (`SELECT 1; DROP TABLE …`) | the guard rejects any `;` followed by non-whitespace outside string literals and comments. Verified: `node:sqlite` `prepare()` silently compiles only the first statement and ignores the rest, so the guard must reject it explicitly instead of relying on the driver |
| Runaway query (recursive CTE, cartesian join) | guard rejects `WITH RECURSIVE`; hard timeout by killing the runner child process (§7.3) |
| Huge result | row limit enforced by wrapping: `SELECT * FROM (<query>) LIMIT <max+1>`; `truncated` flag when max + 1 rows return |
| Plausible but wrong SQL (wrong join, wrong decision vocabulary, wrong period) | schema description with column meanings and value vocabularies in the prompt; 6–8 example question → SQL pairs; executed SQL shown on request (AC-62); clarifying question for ambiguous periods (AC-61); eval questions with expected numbers |
| Reading data outside scope | only `lab.db` + `app.db` are attached; the authorizer denies ATTACH and PRAGMA. Data is synthetic and local |
| Prompt injection via data values | results are returned as data in tool output; the analytics agent has no write tools |

### 7.2 SQL guard (`server/domain/sql-guard`, pure)

Steps, in order. Each rejection has a reason code and is logged.
1. Length ≤ 4000 characters (`TOO_LONG`).
2. Strip `--` and `/* */` comments. Mask string literals (`'…'` with `''` escapes) and quoted identifiers.
3. Remove one optional trailing `;`. Any remaining `;` → `MULTIPLE_STATEMENTS`.
4. The first keyword must be `SELECT` or `WITH`; otherwise `NOT_SELECT`. `WITH RECURSIVE` → `RECURSIVE_NOT_ALLOWED`.
5. Deny-list tokens outside literals: `INSERT`, `UPDATE`, `DELETE`, `REPLACE`, `CREATE`, `DROP`, `ALTER`, `ATTACH`, `DETACH`, `PRAGMA`, `VACUUM`, `REINDEX`, `ANALYZE`, `BEGIN`, `COMMIT`, `ROLLBACK`, `SAVEPOINT`, `RELEASE`, `load_extension`, `INTO` → `FORBIDDEN_KEYWORD`.
6. Pass → wrap with the row limit and send to the runner. The authorizer and the read-only flags remain as independent second and third layers.

### 7.3 Analytics runner process

**Finding verified on this VM (2026-12-03):**
- `worker.terminate()` does **not** interrupt a running synchronous `node:sqlite` query. A recursive-CTE probe kept running until the shell timeout.
- Killing a **child process** stops it immediately: the child exited about 1.06 s after the kill was sent at 1.0 s, and the child started in about 240 ms.

**Decision:** one long-lived child process (`fork`) owns the analytics reader connection. It receives `{ id, sql, maxRows }` over IPC and replies with rows or an error. The parent starts a timer (default 5 s). On timeout, the parent kills the child, answers `TIMEOUT` and starts a fresh child for the next query. The parent writes the audit log for every outcome, including rejections that never reach the child.

**Retry limit (AC-65):** the analytics tool counts attempts per user question (`attempt` 1–3). Attempt 4 returns `RETRY_LIMIT` without executing. The agent then tells the user the question could not be answered.

### 7.4 Override statistics (predefined)

Three parameterized queries over `app.case_decisions` ⋈ `app.cases` ⋈ `lab.products`, grouped by case type, by reason category and by product, filtered by `decided_at` date within `[from, to]`. Each returns total final decisions, the number with `decision_source = 'human'`, and the percentage rounded to one decimal place. The percentage is computed in SQL from integers (AC-67).

---

## 8. Technical Decisions

### D-003-1 `node:sqlite` instead of `better-sqlite3`
**Status:** Accepted · **Date:** 2026-12-03
**Context:**
- The VM runs Windows Server with Node v24.22.1 and npm 11, and has **no C++ build tools** (`cl` not found).
- The exercise loader already uses `node:sqlite`.

**Decision:** Use the built-in `node:sqlite` (`DatabaseSync`). Verified on this VM:
- `readOnly: true` blocks writes ("attempt to write a readonly database"), including to an attached database;
- `setAuthorizer` exists and denies PRAGMA/ATTACH while allowing SELECT and CTEs;
- `StatementSync.columns()` and `iterate()` exist;
- no ExperimentalWarning is printed.

**Rejected alternatives:**
- `better-sqlite3`: a native module. It installs from prebuilt binaries only when a binary exists for the exact Node ABI and platform; otherwise it falls back to node-gyp, which needs Visual Studio Build Tools (absent). It is a mature API, but that is not worth the install risk on course VMs.
- `libsql` / Turso client: also native, and adds remote-database features that are out of scope.

**Consequences:** (+) zero native dependencies; same driver as the loader. (−) Synchronous API: a long query blocks the event loop, hence the separate analytics process. The API surface is younger than better-sqlite3's.
**Review trigger:** A `node:sqlite` API change in a Node upgrade, or the need for async I/O under concurrent users.

### D-003-2 Two database files: `lab.db` (source) and `app.db` (application)
**Status:** Accepted · **Date:** 2026-12-03
**Context:** The provided loader deletes `lab.db` before recreating it. Cases must survive reseeding, and analytics must read both.
**Decision:** Keep separate files. The reader opens `lab.db` read-only and attaches `app.db` read-only.
**Rejected alternatives:**
- One file with app tables: reseeding would destroy the cases, or the loader would have to change (it is a course input).
- Copying the source tables into `app.db`: duplicates data and drifts.

**Consequences:** (+) safe reseed. (−) No foreign keys across files. Integrity of `order_id`/`product_id` is checked in code at case creation.
**Review trigger:** Moving to a server database.

### D-003-3 Repository-only writes, enforced by lint and connection flags
**Status:** Accepted · **Date:** 2026-12-03
**Context:** PRD AC-49 and AC-66: source data is never modified, and the chat and analytics cannot write.
**Decision:** Only `CaseRepository` and `AnalyticsLogRepository` import the writer connection (ESLint `no-restricted-imports` with an allow-list). Every other read uses the read-only, authorizer-guarded reader.
**Rejected alternatives:** One shared read-write connection with careful coding: not enforceable.
**Consequences:** (+) three independent layers (flag, authorizer, lint). (−) Two connections to manage.
**Review trigger:** None for the PoC.

### D-003-4 Hand-written SQL migrations with checksums
**Status:** Accepted · **Date:** 2026-12-03
**Context:** About 8 tables, a synchronous driver, and agents that must be able to read and review schema changes.
**Decision:** Numbered SQL files plus a ~60-line runner with checksums, auto-applied when the writer opens.
**Rejected alternatives:**
- Drizzle / Prisma / Kysely migrations: an extra toolchain. Their `node:sqlite` support varies by version and would need verification, for no benefit at this size.

**Consequences:** (+) plain SQL that is easy to review. (−) No generated types; repositories map rows with zod.
**Review trigger:** More than ~20 tables, or a move to Postgres.

### D-003-5 Analytics queries in a killable child process
**Status:** Accepted · **Date:** 2026-12-03
**Context:** AC-63 requires a query timeout. `node:sqlite` exposes no interrupt or progress handler, and worker termination does not stop a running query (verified).
**Decision:** A long-lived forked runner, killed and respawned on timeout.
**Rejected alternatives:**
- Worker thread: cannot be stopped mid-query (verified).
- Guard-only (no timeout): violates AC-63.
- `better-sqlite3` + worker: same problem, plus the native module.

**Consequences:** (+) a real timeout; the server event loop is never blocked by analytics. (−) About 240 ms respawn after a timeout, and an IPC layer.
**Review trigger:** Node adds an interrupt API to `node:sqlite`.

---

## 9. Diagrams

### Component diagram

```mermaid
flowchart LR
    subgraph Server[Next.js server process]
        CR[CaseRepository]
        AL[AnalyticsLogRepository]
        OR[OrderReadRepository]
        AR[AnalyticsReadRepository]
        MIG[migration runner]
        W[(writer conn: app.db RW, WAL)]
        R[(reader conn: lab.db RO + app.db RO, authorizer)]
        G[sql-guard]
        PM[runner manager: timer, kill, respawn]
    end
    subgraph Child[analytics runner child process]
        RR[(reader conn RO + authorizer)]
    end
    CR & AL & MIG --> W
    OR & AR --> R
    G --> PM -->|IPC sql, maxRows| RR
    PM -->|audit every outcome| AL
    W --> APP[(app.db)]
    R --> LAB[(lab.db)]
    R --> APP
    RR --> LAB
    RR --> APP
    SEED[npm run db:seed] -->|existing loader, cwd DATA_DIR| LAB
    SEED -->|lab-indexes.sql + ANALYZE| LAB
```

### Entity-relationship diagram (app.db + referenced source tables)

```mermaid
erDiagram
    cases ||--o{ case_steps : has
    cases ||--o{ case_proposals : has
    cases ||--o{ chat_messages : has
    cases ||--o| case_decisions : "locked by"
    case_proposals ||--o| case_decisions : "confirmed as"
    analytics_sessions ||--o{ analytics_messages : has
    analytics_sessions ||--o{ analytics_query_log : audits
    cases }o..o| orders : "order_id (lab.db, checked in code)"
    cases }o..o| products : "product_id (lab.db)"
    orders ||--o{ order_items : contains
    orders }o--|| customers : "placed by"
    complaints }o--|| orders : about
    complaints }o--|| products : about
```

### Sequence: guarded analytics query (Phase 2)

```mermaid
sequenceDiagram
    autonumber
    actor M as Support manager
    participant UC as Analytics chat (useChat)
    participant RT as /api/analytics/chat
    participant LLM as ANALYTICS_MODEL
    participant G as sql-guard
    participant PM as runner manager
    participant CH as runner child (RO)
    participant LOG as analytics_query_log
    M->>UC: "Ile zwrotów Nexon X15 w ostatnim kwartale i ile uznano?"
    UC->>RT: message
    RT->>LLM: streamText(schema doc, examples, tools: runSql)
    LLM-->>RT: runSql(SELECT ... ) attempt 1
    RT->>G: validate
    G-->>RT: ok, wrapped with LIMIT 201
    RT->>PM: execute (timeout 5 s)
    PM->>CH: IPC query
    CH-->>PM: rows (n <= 201)
    PM->>LOG: executed, row_count, truncated, duration
    PM-->>RT: rows, truncated flag
    RT-->>UC: tool part + streamed summary + table
    M->>UC: "pokaż SQL"
    UC-->>M: executed SQL from the tool part
```

### Sequence: blocked `DROP TABLE` and timeout

```mermaid
sequenceDiagram
    autonumber
    participant LLM as ANALYTICS_MODEL
    participant RT as analytics route
    participant G as sql-guard
    participant PM as runner manager
    participant CH as runner child
    participant LOG as analytics_query_log
    LLM->>RT: runSql("SELECT 1#59; DROP TABLE orders")
    RT->>G: validate
    G-->>RT: REJECTED MULTIPLE_STATEMENTS
    RT->>LOG: rejected, reason
    RT-->>LLM: tool error (attempt 1 of 3)
    LLM->>RT: runSql(heavy cartesian SELECT) attempt 2
    RT->>G: ok
    RT->>PM: execute
    PM->>CH: IPC query
    Note over PM: 5 s elapsed
    PM->>CH: kill()
    PM->>PM: fork new runner
    PM->>LOG: timeout
    PM-->>RT: TIMEOUT
    RT-->>LLM: tool error (attempt 2 of 3)
```

---

## 10. Testing Strategy

### Test scenarios for this area

| Scenario | Type | Input | Expected output | Edge cases |
|---|---|---|---|---|
| Seed | Integration | clean `DATA_DIR` | `lab.db` with exact row counts; 5 indexes present | second run identical; refuses while server lock exists |
| Migrations | Integration | empty `app.db` | all tables; `schema_migrations` rows | edited applied file → checksum error; rerun is a no-op |
| Reader is read-only | Integration | INSERT / UPDATE / CREATE on `lab` and `app` through reader | each fails ("readonly database" or "not authorized") | PRAGMA and ATTACH denied |
| Writer restricted | Lint | import of writer outside the repositories | ESLint error | — |
| Idempotent case | Integration | `createCase` twice with the same `submission_id` | one row, same ID | — |
| Claim analysis | Integration | two concurrent `claimAnalysis` | exactly one true | from `done` → false |
| Final decision lock | Integration | `saveFinalDecision` twice | second → `CASE_LOCKED` | human without reason → CHECK fails |
| Customer history | Integration | customer 681 | counts match a manual SQL check | customer with no complaints → zeros |
| Index plans | Integration | `db:explain` | plans contain `USING INDEX` for the 5 queries | — |
| SQL guard | Unit | `SELECT 1; DROP TABLE orders`; `select 1 -- ; drop`; `SELECT ';'`; `WITH RECURSIVE`; `PRAGMA table_info(x)`; `select * from orders` | reject / ok (comment stripped) / ok (literal) / reject / reject / ok | lowercase, extra whitespace, trailing `;` allowed |
| Row limit | Integration | `SELECT * FROM order_items` with max 200 | 200 rows, `truncated = true` | exactly 200 rows → not truncated |
| Timeout | Integration | recursive query bypassing the guard via a test hook | `TIMEOUT` ≤ 6 s; next query succeeds on the new child | — |
| Retry limit | Integration | 4 failing attempts | 4th → `RETRY_LIMIT`, not executed, logged | — |
| Override stats | Integration | seeded decisions (3 ai, 1 human) | 25.0% | empty period → zeros, no division error |

### Technical acceptance criteria

- TAC-003-01: After running the full test suite and `db:setup`, the SHA-256 of every file in `course-materials/exercise-data/` is unchanged.
- TAC-003-02: Every write attempt through the reader connection fails in tests; no table in `lab.db` changes row count during E2E runs (checked before and after).
- TAC-003-03: Every analytics execution attempt, including guard rejections and timeouts, produces exactly one `analytics_query_log` row with the session ID.
- TAC-003-04: A guarded query that runs longer than the configured timeout returns `TIMEOUT` within timeout + 1.5 s, and the next query succeeds.
- TAC-003-05: `npm run db:explain` output shows `SEARCH … USING INDEX` (or `COVERING INDEX`) for all five reference queries.
