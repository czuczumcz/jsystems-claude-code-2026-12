# ADR-002: Decision Pipeline — Rules, Jev, Routing and Knowledge Base

**Date:** 2026-12-03
**Status:** Accepted
**Relates to:** `docs/ADR/000-main-architecture.md`

---

## 1. Scope

Covers:
- the pipeline orchestration;
- the deterministic rules engine and date arithmetic;
- the hard rules;
- the Jev decision model call (endpoint, client, exact questions, compact state, thresholds);
- routing and final-proposal enforcement;
- prompt-injection heuristics;
- the product-card knowledge base.

Does not cover:
- the LLM calls themselves (ADR-001);
- storage (ADR-003);
- UI (ADR-004).

---

## 2. Technology Documentation References

| Library / API | Context7 ID or official docs | Used for |
|---|---|---|
| OpenRouter Decisions API (Alpha) | https://openrouter.ai/docs/guides/community/jev-tutorial · https://openrouter.ai/docs/api/api-reference/alphadecisions/submit-a-decisions-request.md | Jev endpoint and request/response shape |
| TypeSafe SDK guide (evaluated, rejected) | https://openrouter.ai/docs/guides/community/typesafe-sdk | Comparison |
| TypeSafe primitives (`noul`, `choice`, `score`) | https://docs.typesafe.ai/primitives.md | Question design |
| TypeSafe confidence | https://docs.typesafe.ai/confidence.md | `confidence` semantics |
| TypeSafe model jaggedness | https://docs.typesafe.ai/model-jaggedness.md | What must stay in code |
| TypeSafe state concepts | https://docs.typesafe.ai/concepts/state.md | Compact state design |
| TypeSafe errors | https://docs.typesafe.ai/api/errors.md | Retry policy |
| Jev 1.13 endpoint metadata | https://openrouter.ai/api/v1/models/typesafe/jev-1.13/endpoints | Context 262144, input price $0.042 / M tokens, no supported sampling params |
| zod 4 | https://zod.dev | Answer validation |

Facts verified on 2026-12-03:
- **Endpoint:** `POST https://openrouter.ai/api/alpha/decisions`. It is Alpha: "the shape may change".
- **Request:** `model`, `state`, `questions` (a map from question name to `{type, instructions?, criteria?}`), and optionally `assets` and `session_id`.
- **Response:** `id`, `model` (dated snapshot, e.g. `typesafe/jev-1.13-20260917`), `answers` and `usage` (with `cost`).
- **Answer shapes:**
  - `noul`: `{ noul: P(yes) }`;
  - `choice`: `{ choice, probabilities, confidence }`;
  - possible `refusal` answers.
- **Confirmed by the first real capture on 2026-12-04 (T09, gate G1):** every answer carries a `type` key (`noul`, `choice`, `refusal`); a refusal is `{ "type": "refusal" }` with no value; noul may add an optional `confidence`. A `choice` question has no `options` array: its options are the keys of `criteria`, sent in safest-first order. With a BYOK key `usage.cost` is 0 and the real cost is `usage.cost_details.upstream_inference_cost`. No `retry-after` or rate-limit headers appear on a 200 response. Recording: `app/tests/fixtures/recordings/jev-complaint-ok.json`.
- **Behaviour:**
  - Questions in one request are answered independently.
  - There is no seed. Probabilities vary slightly between runs.
  - There is a first-option bias in `choice`.
  - Probabilities are not documented as calibrated; thresholds must be tuned on labelled data.

---

## 3. Component Design

### 3.1 Pipeline service (`server/services/pipeline-service`)

Runs these steps in order and records each one as a `case_steps` row:
1. **image** (ADR-001 §3.3);
2. **rules**;
3. **jev**;
4. **agent** (ADR-001 §3.4), followed by **finalize**.

Rules depend only on stored data, so they never fail for external reasons. A code exception in the rules step is a bug: it fails the run with `data-error` and status `failed`.

Dependencies for retry (AC-46):

| Failed step | Rerun |
|---|---|
| image | image → jev → agent (rules reused) |
| jev | jev → agent |
| agent | agent |

The service emits progress events (`waiting`/`running`/`done`/`unavailable`) through a callback that the route turns into `data-progress` parts. The total pipeline budget is enforced by per-step timeouts from `decision-config.json`.

Default per-step timeouts (configurable):

| Step | Timeout | Retries |
|---|---|---|
| image | 20 s | 1 retry on schema-invalid output |
| jev | 10 s | 2 retries on 429/529 with exponential backoff 1 s / 2 s |
| agent | 30 s | 1 retry on schema-invalid output |

### 3.2 Date arithmetic (`server/domain/dates`)

- Dates are ISO `YYYY-MM-DD` strings, parsed as UTC calendar dates. No time of day and no local time zone are used.
- `daysBetween(purchase, business)` = whole calendar days (business − purchase).
- `addCalendarMonths(date, n)`: when the target month is shorter, the result is clamped to its last day (2024-02-29 + 24 months = 2026-02-28).
- `fullMonthsBetween(purchase, business)` = the largest `m` such that `addCalendarMonths(purchase, m) ≤ business`. It is used for display ("Miesięcy od zakupu").
- No date library: three pure functions with exhaustive unit tests are smaller than a dependency, and they avoid time-zone pitfalls on Windows.

### 3.3 Rules engine (`server/domain/rules`)

**Input:**
- case input: type, reason category, form purchase date, product ID (from the order item or resolved by name);
- order snapshot or `null`;
- parsed card or `null`;
- business date;
- known-issue window config (§3.6).

**Output:** `RuleResults` (§4).

**Effective purchase date:** the order date when an order is loaded, otherwise the form date (AC-21).

**Hard rules.** Each code ID maps to a rule ID in `docs/policies/returns-policy.md` (`ZW-n`), `docs/policies/complaints-policy.md` (`RK-n`), or the shared rules in both files (`OG-n`). The first message cites the policy ID:

| Code ID | Policy ID | Condition | Effect |
|---|---|---|---|
| `HR_RETURN_WINDOW` | ZW-1, ZW-5 | type = return and days since purchase > 14 | decision forced to `reject` |
| `HR_WARRANTY` | RK-1 | type = complaint and business date > purchase + 24 months | decision forced to `reject` |
| `HR_ORDER_STATUS` | OG-1 | order status `cancelled` or `pending` | decision forced to `reject`; routing `human` |
| `HR_NO_ORDER` | OG-1 | no order number given | routing `human` |
| `HR_UNCOVERED_REASON` | ZW-7 / RK-8 | reason `wrong item delivered` (return) or `damaged in transport` (complaint) | routing `human` |
| `HR_PRODUCT_NOT_IN_ORDER` | OG-2 | order loaded but product not among its items (defensive; the UI picks from items) | routing `human` |

Non-hard routing reasons map to policy IDs too:

| Routing reason | Policy ID |
|---|---|
| mismatch | OG-2 |
| injection | OG-3 |
| partial refund | ZW-6 |
| `BATCH_UNVERIFIED` | RK-6 |

`kb-metadata.json` verdicts map as follows: `qualifies` → RK-4, `excludes` → RK-5.

`HR_RETURN_WINDOW` applies to returns and `HR_WARRANTY` applies to complaints. A return outside the window may still be within warranty. The agent then mentions the complaint path (PRD 4.3).

Additional (non-hard) routing reasons computed in code:
- **form/order mismatch** → human;
- **injection suspected** (heuristic or agent flag or text visible in the image) → human;
- **batch-limited known issue matched** → human (§3.6).

### 3.4 Routing and finalize (`server/domain/routing`)

**`applyThresholds(jevAnswers, config, ruleResults)`** → interpreted judgments (value + `meetsThreshold`) and a preliminary routing:
- A judgment that the routing depends on and that fails its threshold → reason `LOW_CONFIDENCE:<question>`.
- `known_issue_match` counts only when `knownIssueListed = true`. Otherwise it is shown in the panel but ignored for routing.
- A `refusal` answer counts as a failed threshold for that question.

**`finalize(proposal, ruleResults, interpretedJev | unavailable, flags)`** runs these steps in this order:
1. **Hard-rule decision.** If a hard rule forces `reject` and the agent proposed something else, set decision = `reject` and `hardRuleOverride = ruleId`.
2. **Collect human reasons:**
   - hard rules with a human effect;
   - an image or Jev step that is unavailable;
   - low-confidence judgments;
   - mismatch;
   - injection;
   - `partial_refund` proposed by the agent or recommended by Jev above threshold (AC-30);
   - batch-limited known issue matched;
   - **conflicts**: see the table below.
3. **Set the routing:**
   - any human reason → `human`;
   - else Jev `next_step = ask_customer` above threshold → `ask_info`;
   - else `next_step = decide_automatically` above threshold and the agent's decision equals Jev's recommendation → `auto` (AC-28);
   - else `human`.

Conflicts checked in step 2 (AC-33):

| Agent says | Code checks against | Conflict when |
|---|---|---|
| decision | Jev `recommended_decision` | it differs and Jev's answer meets its threshold. Not counted when a hard rule already decided |
| `accept` on a complaint | `user_caused_damage` | Jev says yes and meets its threshold |
| `knownIssue.cardVerdict` = qualifies | `known_issue_match` | Jev says no and meets its threshold |
| `accept` | the card text | the card is flagged as excluding for the matched issue (§3.6) |

The output is a `FinalizedProposal`, plus routing reasons, each with a code and Polish text.

The same `finalize` validates chat revisions (`proposeRevision`, ADR-001 §5). A revision that would need a hard-rule override is **rejected**, not overridden, so the agent explains the conflict instead (PRD 4.6).

### 3.5 Knowledge base (`server/kb`)

- At startup, parse the 12 files in `KB_DIR`:
  - product name (title line);
  - `ID w bazie` (product ID);
  - category;
  - sections "Specyfikacja", "Gwarancja i zwroty" and "Znane problemy".
- `knownIssueListed` = the "Znane problemy" section exists and its text does not start with "Brak znanych wad seryjnych" and does not state that the product "NIE jest objety" a problem (Nexon X15 Creator, found in T05). The full section text is kept either way. For example, Nexon Tab S8's "rysik sprzedawany osobno" matters for completeness in returns.
- **Card lookup:** by product ID. When there is no order, the form model name is normalized (lower case, diacritics folded, whitespace collapsed) and matched exactly against product names in `lab.db`. If no product matches, there is no card and no product ID.
- **Case card injection:** the full text of the one matching card (~1–2 KB) goes into the agent prompt. The "Znane problemy" text goes into the Jev state.
- **`searchProductCards` tool:** in-memory keyword search over section chunks (12 cards × 3 sections). Text is normalized (lower case, Polish diacritics folded, because the cards are written without diacritics while users type with them). Sections are scored by matched query terms, with a bonus for the requested product ID. The top 3 are returned.

### 3.6 Known-issue metadata (`app/config/kb-metadata.json`)

Some known issues need facts that Jev cannot evaluate (dates) or that code must apply consistently (exclusions). A small committed metadata file, keyed by product ID, records per card:

| Field | Meaning |
|---|---|
| `verdict` | `qualifies` or `excludes` |
| `affectedPurchaseFrom` / `affectedPurchaseTo` | optional purchase-date window (batch proxy) |

Initial content, taken from the cards; the batch windows are PRD §12 assumptions:

| Product (ID) | Verdict | Batch window |
|---|---|---|
| Nexon X15 (1) | qualifies | from 2025-10-01 |
| SonicWave ANC 700 (9) | qualifies | to 2024-10-31 |
| Pixelon P9 Pro (5) | excludes | — |
| Aurix View 27Q (8) | excludes | — |
| Aurix ProBook 14 (3) | excludes | — |
| Velar Watch 2 (10) | excludes | — |
| Nexon X15 Creator (12) | no listed issue (explicitly not affected by the X15 battery issue) | — |

The rules engine computes `purchaseInKnownIssueWindow` (`inside` / `outside` / `not_applicable`) and passes the boolean form to Jev and the agent.

If Jev's `known_issue_match` = yes and the issue has a batch window, the routing reason `BATCH_UNVERIFIED` → human. The data has no batch numbers (PRD §8).

### 3.7 Injection heuristic (`server/domain/injection`)

- A configurable list of case- and diacritics-insensitive patterns is applied to the description and to `ImageAnalysis.visibleText`.
- Initial list:
  - instructions to ignore rules or instructions (Polish and English);
  - "uznaj reklamację" / "zaakceptuj zwrot" addressed to the system;
  - "system prompt" or "jesteś teraz";
  - SQL fragments (`drop table`, `; --`).
- A match → `injectionSuspected = true`, the routing reason `INJECTION`, and the panel note "Opis zawiera polecenia dla systemu".
- The description is still passed to Jev and the agent, marked as untrusted customer text.

### 3.8 Jev client (`server/jev`)

- **Request:** plain `fetch` POST to `JEV_DECISIONS_URL` with `Authorization: Bearer OPENROUTER_API_KEY` and JSON.
- **Model:** always the pinned `JEV_MODEL` (default `typesafe/jev-1.13`). The client refuses aliases such as `~typesafe/jev-latest`: a model ID without an explicit version fails config validation.
- **Questions:** all four in **one request**, defined in §4.3.
- **Answer validation:** a zod schema requires exactly the four keys with the expected types. `noul` must be within 0–1. `choice` must have probabilities for every option and a `choice` among the options.
- **Failure:** a missing key or invalid shape → step `failed` with code `JEV_INVALID_SHAPE` (AC-26). A `refusal` for one question is kept and treated as below threshold.
- **Retries:** 429 and 529 → retry with backoff, honouring `retry-after`. Other 4xx errors → no retry. 5xx errors and timeouts → one retry.
- **Stored per call:** the request body (with the description), the response, the snapshot `model`, `usage.cost` and latency, all in `case_steps`. These records are also the source of integration-test recordings (ADR-005).

---

## 4. Data Structures

### 4.1 RuleResults

| Field | Type | Notes |
|---|---|---|
| `businessDate` | date | from config, stored |
| `orderGiven` | boolean | |
| `orderFound` | yes / no / not_given | |
| `orderStatus` | completed / cancelled / pending / n_a | |
| `productInOrder` | yes / no / n_a | |
| `effectivePurchaseDate` | date | order date or form date |
| `purchaseDateSource` | order / form | |
| `daysSincePurchase` | integer | |
| `monthsSincePurchase` | integer | full months |
| `returnWindow` | open / closed / n_a | n_a for complaints |
| `warranty` | active / expired | |
| `warrantyEndDate` | date | purchase + 24 months, clamped |
| `productId` | integer or null | |
| `cardExists` | boolean | |
| `knownIssueListed` | boolean | |
| `knownIssueText` | text or null | full "Znane problemy" section |
| `knownIssueVerdict` | qualifies / excludes / none | from kb-metadata |
| `purchaseInKnownIssueWindow` | inside / outside / not_applicable | |
| `mismatches` | list of { field, formValue, orderValue } | category, model, purchase date |
| `hardRules` | list of { id, effect: reject / human, messagePl } | triggered rules only |
| `customerHistory` | { priorComplaints, priorReturns, reasonCategories[] } | counts from `lab.complaints` + app cases |

### 4.2 Compact Jev state (exact fields)

Structured object with descriptive keys. Facts only, no dates and no arithmetic. Booleans are computed by the rules engine. Counts are small integers.

| Key | Content |
|---|---|
| `case_type` | "complaint" or "return" |
| `reason_category` | English category value |
| `product` | { `name`, `category` } |
| `customer_report_untrusted` | the form description, verbatim (may be empty for returns) |
| `image_description` | `ImageAnalysis.summaryPl` + key fields (`damageVisible`, `likelyCause`, `signsOfUse`, `appearsComplete`) or "unavailable" |
| `product_known_issue` | `knownIssueText` or "none documented" |
| `facts` | { `order_verified`, `order_status_ok`, `within_return_window` (null for complaints), `within_warranty`, `purchase_in_known_issue_batch_window` (null when not applicable), `form_matches_order` } |
| `customer_history` | { `prior_complaints`, `prior_returns`, `prior_reason_categories` } |
| `policy_summary` | 3–5 short sentences: the return rule, the warranty rule, the known-issue rule |

Not sent:
- dates;
- day or month counts;
- prices;
- customer names or IDs;
- the full card;
- the image itself (AC-25).

### 4.3 Jev questions (exact)

Option order is deliberate. Jev leans toward the first option, so the safest option comes first.

| Name | Type | Instructions (summary; exact wording in `prompts/jev-questions.json`, versioned) | Criteria / options |
|---|---|---|---|
| `known_issue_match` | `noul` | Does the problem in `customer_report_untrusted` and `image_description` match the symptoms in `product_known_issue`? | true: same symptom as the documented issue; false: different problem or no documented issue |
| `user_caused_damage` | `noul` | Do the image description and report indicate damage or wear caused by the customer (drop, impact, liquid, misuse, signs of use), not a manufacturing defect? | true: user-caused damage or signs of use; false: no damage, or defect/wear not caused by the user |
| `recommended_decision` | `choice` | Given the facts and `policy_summary`, which outcome fits the case? | `reject` → `partial_refund` → `accept` (each with a one-line policy criterion) |
| `next_step` | `choice` | How should this case proceed? | `send_to_human` → `ask_customer` → `decide_automatically` |

### 4.4 Thresholds (`decision-config.json`)

| Key | Initial value | Meaning |
|---|---|---|
| `jev.model` | `typesafe/jev-1.13` | pinned; thresholds are valid only for this version |
| `thresholds.known_issue_match` | yesAt 0.70, noAt 0.30 | `noul` value between the two = uncertain → below threshold |
| `thresholds.user_caused_damage` | yesAt 0.70, noAt 0.30 | same |
| `thresholds.recommended_decision` | minTop 0.60 | top option probability |
| `thresholds.next_step` | minTop 0.60 | top option probability |
| `thresholdsTunedOn` | eval report ID + date | written by the tuning run (ADR-005) |

A value exactly at a threshold counts as met. These initial values are placeholders. Tuning on the evaluation set replaces them (AC-55).

### 4.5 Judgments: what stays in code and why

| Judgment | Where | Why |
|---|---|---|
| Days/months since purchase, return window, warranty end | Code | TypeSafe docs: Jev "is not a calculator", reads dates as text. The PRD requires code for all arithmetic (AC-18) |
| Order exists / status / product in order | Code | Database facts, not judgments |
| Card exists, known issue listed, verdict, batch window | Code (+ metadata) | Deterministic lookup; date window comparison |
| Hard-rule outcomes | Code | Must win in 100% of cases (AC-56); no model variance allowed |
| Threshold application, routing, conflict detection | Code | Auditable, tunable, testable |
| Symptom ↔ known-issue match | Jev (+ agent explanation) | Semantic text comparison |
| User-caused damage | Jev (from the image description) | Semantic judgment with probability |
| Recommended decision, next step | Jev (cross-checked against the agent) | Second opinion with probabilities; never final |
| Justification text, customer questions | Agent | Free text; Jev cannot generate text |

---

## 5. Interface Contracts

| Interface | Input | Output | Errors |
|---|---|---|---|
| `computeRules(caseInput, order, card, kbMeta, businessDate)` | as §3.3 | `RuleResults` | throws only on programmer error (invalid date string) |
| `buildJevRequest(ruleResults, imageAnalysis, caseInput, config)` | | Decisions API body (§4.2–4.3) | — |
| `callJev(body)` | | validated `JevAnswers` + meta (snapshot, cost, latency) | `JEV_TIMEOUT`, `JEV_HTTP_<status>`, `JEV_INVALID_SHAPE` |
| `applyThresholds(answers, config, ruleResults)` | | interpreted judgments + low-confidence reasons | — |
| `finalize(proposal, ruleResults, interpreted, flags)` | | `FinalizedProposal` | — |
| `kb.getCard(productId)` / `kb.resolveProductByName(name)` / `kb.search(query, productId?)` | | card / product ID / sections | — |
| `detectInjection(text)` | | boolean + matched pattern IDs | — |

---

## 6. Technical Decisions

### D-002-1 Plain fetch to the Decisions API instead of the TypeSafe SDK
**Status:** Accepted (user decision) · **Date:** 2026-12-03
**Context:** OpenRouter offers two ways to call Jev:
- the OpenRouter Decisions API (`/api/alpha/decisions`);
- a TypeSafe-compatible endpoint used by `@typesafe-ai/sdk` 0.7.0 (`baseURL https://openrouter.ai/api` → `/v1/systemone`).

**Decision:** Plain `fetch` with a zod answer schema and a small retry loop, with the URL in config.
**Rejected alternatives:**
- TypeSafe SDK: it has typed helpers and built-in retries, and no runtime dependencies. However:
  - it defaults to `jev-latest` (which already points to 1.14 on TypeSafe), so we would have to override it to keep the pin;
  - it compresses request bodies by default, which makes recordings unreadable;
  - it uses a different endpoint than the OpenRouter tutorial.
- One request per question: about 12× more expensive and slower according to TypeSafe benchmarks. Questions are independent anyway.

**Consequences:** (+) readable request/response recordings, an explicit model pin, `usage.cost` per call, no new dependency. (−) The endpoint is Alpha. If its shape changes, only the client and its zod schema change, and a fresh real capture is required before mocks are updated.
**Review trigger:** The Decisions API leaves Alpha with a breaking change, or we need `box`/image questions (Jev 1.14).

### D-002-2 Jev reasons over text only (no image asset)
**Status:** Accepted · **Date:** 2026-12-03
**Context:** Jev accepts image assets, but AC-25 defines a compact text summary. TypeSafe image input also needs an extra opt-in header and PNG/JPEG within 280–1568 px.
**Decision:** Send the image description only.
**Rejected alternatives:** Send the image as an asset: a second visual judgment could disagree with the vision model in ways that are hard to explain to the user.
**Consequences:** (+) one source of visual truth, which the panel shows. (−) Jev's quality depends on the image description.
**Review trigger:** Evaluation shows `user_caused_damage` errors traced to poor image descriptions.

### D-002-3 Safest option first, thresholds in committed config
**Status:** Accepted · **Date:** 2026-12-03
**Context:** Jev has a first-option bias, no seed, and uncalibrated probabilities.
**Decision:** Order `choice` options safest-first. Keep per-question thresholds in `decision-config.json`, tuned on the eval set and reviewed in Git. Assertions check routing outcomes, not exact probabilities.
**Rejected alternatives:**
- Thresholds in env: changes would not be reviewed or tied to an eval report.
- Neutral order: bias toward `accept` or `decide_automatically` is the risky direction.

**Consequences:** (+) bias errs toward human review. (−) Somewhat more cases routed to humans.
**Review trigger:** More than 50% of eval cases expected `auto` end up routed `human`.

### D-002-4 Known-issue metadata file
**Status:** Accepted · **Date:** 2026-12-03
**Context:**
- Exclusion verdicts (P9 Pro, Aurix View, ProBook, Velar Watch) and batch windows (X15, SonicWave) are written in free text in the cards.
- The card files are read-only course inputs and have no structured fields.
- Jev cannot compare dates.

**Decision:** A committed `kb-metadata.json`, keyed by product ID, with `verdict` and the optional purchase-date window. It is used by rules and conflict checks. Card text stays the citation source.
**Rejected alternatives:**
- Let the agent infer exclusions every time: inconsistent, and not checkable in code.
- Edit the card files: they are shared course data.

**Consequences:** (+) deterministic, testable exclusions. (−) Two sources must stay in sync when cards change; a unit test fails if a card has a "Znane problemy" section without a metadata entry.
**Review trigger:** The KB grows beyond ~50 cards (move metadata into front matter).

### D-002-5 Knowledge base: full card injection + in-memory search
**Status:** Accepted · **Date:** 2026-12-03
**Context:** There are 12 cards, each ~1–2 KB, ~20 KB in total. The pipeline always knows the product, and the chat tool needs keyword search.
**Decision:** Inject the full matching card into the agent prompt. Search cards in memory with normalized keywords for the tool.
**Rejected alternatives:**
- **SQLite FTS5:** adds an index and migrations for 36 chunks with no quality gain. It becomes worth it at **~200+ cards (~500+ sections or > 1 MB of text)**, where in-memory scoring gets noisy and ranking (bm25) and prefix queries matter.
- **Local embedding model + vector search (sqlite-vec or similar):** adds a model download, a native extension and an embedding pipeline. It becomes worth it when **the evaluation shows paraphrase misses keyword search cannot fix** (e.g. "szybko się rozładowuje" vs "degradacja ogniwa"), typically at **~1000+ sections** or with multilingual cards. A hybrid (FTS5 + embeddings) is the step after that.

**Consequences:** (+) zero infrastructure. (−) Keyword search misses synonyms. This is acceptable because the pipeline does not depend on search: it uses the card by product ID.
**Review trigger:** The thresholds above, or eval cases failing because of search misses.

---

## 7. Diagrams

### Component / class diagram

```mermaid
classDiagram
    class PipelineService {
      +run(caseId, onEvent)
      +retry(caseId, onEvent)
    }
    class RulesEngine {
      +computeRules(input, order, card, kbMeta, businessDate) RuleResults
    }
    class Dates {
      +daysBetween(a, b) int
      +addCalendarMonths(d, n) date
      +fullMonthsBetween(a, b) int
    }
    class JevClient {
      +buildRequest(rules, image, input, cfg)
      +call(body) JevAnswers
    }
    class Routing {
      +applyThresholds(answers, cfg, rules)
      +finalize(proposal, rules, jev, flags) FinalizedProposal
    }
    class KnowledgeBase {
      +getCard(productId)
      +resolveProductByName(name)
      +search(query, productId)
    }
    class InjectionDetector {
      +detect(text) Result
    }
    PipelineService --> RulesEngine
    PipelineService --> JevClient
    PipelineService --> Routing
    PipelineService --> KnowledgeBase
    PipelineService --> InjectionDetector
    RulesEngine --> Dates
    Routing ..> RulesEngine : RuleResults
```

### Routing decision flow

```mermaid
flowchart TD
    S[Agent proposal + RuleResults + Jev] --> H1{Hard rule forces reject?}
    H1 -- yes --> OV[decision = reject; hardRuleOverride if agent differed]
    H1 -- no --> KEEP[decision = agent decision]
    OV --> HR
    KEEP --> HR{Any human reason?<br/>hard rule human, step unavailable,<br/>low confidence, mismatch, injection,<br/>partial refund, batch unverified, conflict}
    HR -- yes --> HUM[routing = human + reasons]
    HR -- no --> ASK{Jev next_step = ask_customer<br/>above threshold?}
    ASK -- yes --> AI[routing = ask_info]
    ASK -- no --> AUTO{next_step = decide_automatically<br/>above threshold AND<br/>agent decision = Jev decision?}
    AUTO -- yes --> AU[routing = auto: Gotowe do zatwierdzenia]
    AUTO -- no --> HUM
```

### Sequence: Jev call with retry

```mermaid
sequenceDiagram
    autonumber
    participant P as PipelineService
    participant B as JevClient.buildRequest
    participant C as JevClient.call
    participant OR as OpenRouter /api/alpha/decisions
    P->>B: RuleResults, ImageAnalysis, case input
    B-->>P: { model: typesafe/jev-1.13, state, questions x4 }
    P->>C: body (timeout 10 s)
    C->>OR: POST (Bearer OPENROUTER_API_KEY)
    OR-->>C: 529
    C->>C: wait 1 s (or retry-after)
    C->>OR: POST
    OR-->>C: 200 { model: jev-1.13-20260917, answers, usage }
    C->>C: zod validate 4 answers
    C-->>P: JevAnswers + snapshot + cost
    P->>P: applyThresholds -> interpreted + reasons
```

---

## 8. Testing Strategy

### Test scenarios for this area

| Scenario | Type | Input | Expected output | Edge cases |
|---|---|---|---|---|
| Day 14 / 15 | Unit | purchase 2026-06-17 / 2026-06-16, BD 2026-07-01 | `returnWindow` open / closed; `HR_RETURN_WINDOW` only for day 15 | day 0; purchase = BD |
| Month 24 / 25 | Unit | purchase 2024-07-01 / 2024-06-30, BD 2026-07-01 | warranty active / expired | 2024-02-29 → end 2026-02-28; BD 2026-02-28 active, 2026-03-01 expired |
| Order date wins | Unit | order date 2026-06-10, form date 2026-06-25 | effective date 2026-06-10; mismatch recorded | no order → form date |
| Order status | Unit | cancelled / pending | `HR_ORDER_STATUS` reject + human | completed → none |
| Uncovered reasons | Unit | damaged in transport / wrong item delivered | `HR_UNCOVERED_REASON` | — |
| Card parsing | Unit | all 12 real cards | IDs 1–12 parsed; `knownIssueListed` true for X15, ProBook, View 27Q, P9 Pro, ANC 700, Watch 2; false for the others | X13 Air "Brak znanych wad seryjnych. Zawiasy…" → false with text kept |
| Metadata consistency | Unit | cards + `kb-metadata.json` | every listed issue has a verdict | missing entry → test fails |
| Name resolution | Unit | "nexon x15", "Nexon  X15 Creator", "Nexon X 15" | 1, 12, no match | diacritics |
| Jev request builder | Unit | rule results with dates | state has no date strings or day counts (regex assertion); 4 questions in the safest-first order | description containing quotes or JSON |
| Jev answer parsing | Unit | valid; missing key; `refusal` for one question; probability 1.2 | ok; `JEV_INVALID_SHAPE`; below threshold for that question; invalid | — |
| Thresholds | Unit | noul 0.70 / 0.69 / 0.30 / 0.31 | yes-met / uncertain / no-met / uncertain | `known_issue_match` ignored when no listed issue |
| Finalize matrix | Unit | table of (hard rule, Jev, agent, flags) | expected decision, routing, reasons | all AC-28 conditions individually false → not auto |
| Batch window | Unit | X15 purchase 2025-09-30 / 2025-10-01; ANC 700 2024-10-31 / 2024-11-01 | outside / inside; inside / outside | match + window → `BATCH_UNVERIFIED` |
| Injection | Unit | Polish and English patterns, with and without diacritics | detected | normal text "zasady zwrotu" not flagged |
| Jev client HTTP | Integration (recorded JSON, stubbed fetch) | 200; 429 then 200; 400; timeout | answers; retried; failed no retry; failed after retry | `retry-after` honoured |
| Pipeline with Jev failure | Integration | Jev stub returns 529 ×3 | step failed, routing human, agent still runs | retry reruns jev + agent only |

### Technical acceptance criteria

- TAC-002-01: The rules engine, dates, routing and injection modules have 100% branch coverage.
- TAC-002-02: A unit test asserts that no serialized Jev request contains a substring matching `\d{4}-\d{2}-\d{2}` or the keys `days`/`months`.
- TAC-002-03: Config validation rejects any `JEV_MODEL` without an explicit version suffix (e.g. `~typesafe/jev-latest`, `typesafe/jev`).
- TAC-002-04: For every eval case whose expected outcome comes from a hard rule, `finalize` returns the expected decision in 100% of runs, independent of the Jev and agent outputs (property test with random Jev/agent inputs).
- TAC-002-05: Each `case_steps` row for `jev` stores the response `model` snapshot, `usage.cost` and the thresholds applied.
