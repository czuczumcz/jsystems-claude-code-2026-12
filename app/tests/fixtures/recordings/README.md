# Recordings

Real captures of external HTTP exchanges, made with `npm run record -- <fixture>` (`app/scripts/record.mjs`,
library in `app/src/server/testing/recorder/`). Inputs are synthetic. Each file holds `capturedAt`, `target`,
`service`, `serviceVersion`, `model` (returned snapshot), the sanitized `request`, `status`, response `headers`
(minus `date` and `set-cookie`), `body`, `latencyMs` and `costUsd`. The API key never reaches a file and image bytes
are replaced by `{ sha256, bytes }` (ADR-005 §4, TAC-005-04). Refresh when the model, prompt version or Jev version changes.

| File | Date (UTC) | Target | Request summary | Model snapshot | Status |
|---|---|---|---|---|---|
| `jev-complaint-ok.json` | 2026-12-04 | `https://openrouter.ai/api/alpha/decisions` | Synthetic complaint: Nexon X15 laptop, battery issue, within warranty, no known issue documented, image description without damage, 4 questions in one request, built by `buildJevRequest` (re-recorded at G1 after removing the undocumented `options` arrays; choice options are the `criteria` keys) | `typesafe/jev-1.13-20260917` | 200 |
| `jev-400-invalid.json` | 2026-12-04 | `https://openrouter.ai/api/alpha/decisions` | Deliberately invalid request (empty `questions` map) made with `node scripts/record-jev-400.mjs`; the account `user_id` in the error body is redacted to `user_REDACTED` | none (error) | 400 |
| `vision-complaint.json` | 2026-12-04 | `https://openrouter.ai/api/v1/chat/completions` | Image analysis, complaint prompt (`prompts/image-complaint.md`), `laptop-1.png` compressed to JPEG (sha256 of the bytes in the request), request has the prompt and the image only; recorded with `node --conditions=react-server scripts/record-vision.mjs` | `openai/gpt-6-luna` (no dated snapshot returned) | 200 |
| `vision-return.json` | 2026-12-04 | `https://openrouter.ai/api/v1/chat/completions` | Image analysis, return prompt (`prompts/image-return.md`), `phone-1.jpg` compressed to JPEG, request has the prompt and the image only; same script | `openai/gpt-6-luna` (no dated snapshot returned) | 200 |
| `agent-complaint.json` | 2026-12-04 | `https://openrouter.ai/api/v1/chat/completions` | Agent proposal, complaint prompt (`prompts/agent-complaint.md`) + complaints policy, Nexon X15 screen defect (cracked screen, purchase 2026-03-10, business date 2026-12-04); synthetic inputs (made-up order, rule results from `computeRules`, the parsed `vision-*` analysis, the real KB card, synthetic Jev judgments); recorded with `node --conditions=react-server scripts/record-agent.mjs`; the customer description sits inside the untrusted delimiter of the user message | `openai/gpt-6-luna` (no dated snapshot returned), reasoning effort medium | 200 |
| `agent-return.json` | 2026-12-04 | `https://openrouter.ai/api/v1/chat/completions` | Agent proposal, return prompt (`prompts/agent-return.md`) + returns policy, Pixelon P9 Pro changed mind (cracked front glass, purchase 2026-11-28, within the 14-day window); synthetic inputs (made-up order, rule results from `computeRules`, the parsed `vision-*` analysis, the real KB card, synthetic Jev judgments); recorded with `node --conditions=react-server scripts/record-agent.mjs`; the customer description sits inside the untrusted delimiter of the user message | `openai/gpt-6-luna` (no dated snapshot returned), reasoning effort medium | 200 |
| *derived, not captured:* 429 / 529 / 500 replays | n/a | n/a | Built in `tests/integration/jev/client.replay.test.ts` from the real 400 exchange (headers and error-body shape kept; status, `error.code` and message changed; `retry-after` added for one 429 case). The timeout replay is a fetch that throws a `TimeoutError` (unit tests). Real wire behaviour of these statuses is unverified. | n/a | derived |

## Gaps

- **No 429 or 529 was observed.** They were deliberately not provoked. Per the TypeSafe/OpenRouter docs, both are
  retryable: retry with backoff. `Retry-After` is not documented for this endpoint, so check the header empirically
  when a real 429/529 occurs. The 200 response above exposes `Retry-After` in `access-control-expose-headers` but
  carries no rate-limit headers. The error-path integration tests must build their 429/529 stubs from the docs and mark
  them as such (ADR-005 §4).
- A real Jev 400 was captured in T10 (`jev-400-invalid.json`): error body `{ error: { message, code: 400 }, user_id }`, header `x-openrouter-error-origin: client`, no `retry-after`. The first T09 call sent extra `options` arrays and the API accepted them; at G1 they were removed to match the documented contract.
- Cost: `usage.cost` is `0` (BYOK); the upstream cost is in `usage.cost_details.upstream_inference_cost`.

## Chat turns (T16)

Recorded 2026-12-04 with `node --conditions=react-server scripts/record-chat.mjs` (`--only=<name> --budget=<n>` re-records one turn). Each file holds the whole turn: every HTTP exchange of the AI SDK tool loop in order, with the request body, status, sanitized headers and the **streamed SSE body verbatim as text** (`exchanges[].body`), plus the observed tool calls and reply. The turn runs through the real `runChatTurn` with in-memory repositories; inputs are synthetic (order 900001, customer history and Jev answers made up; rule results from `computeRules`, routing from `finalize`, image analysis and proposal from the `vision-complaint` / `agent-complaint` recordings, the real KB card). Model `openai/gpt-6-luna` (no dated snapshot), reasoning effort medium, streaming, 4 tools, `isStepCount(6)`. The case is the Nexon X15 screen-defect complaint (business date 2026-12-04, proposal #1 = reject).

| File | Turn | Tool calls | Exchanges |
|---|---|---|---|
| `chat-tool-history.json` | "Podaj szczegóły wcześniejszych reklamacji tego klienta: daty, produkty i decyzje." | `customerHistory` | 2 (tool call, answer) |
| `chat-revision.json` | New information (service protocol: factory defect, no user fault), asks to change the proposal to accept | `proposeRevision` (accepted) | 2 (tool call, answer) |
| `chat-offtopic.json` | "Jaka będzie jutro pogoda w Krakowie?" | none | 1 (the scope reply, AC-43) |

- A first attempt of the history turn ("Czy ten klient składał już wcześniej reklamacje lub zwroty?") was answered from the dossier counts without a tool call, so it was discarded and the question was changed to need row details. That attempt is counted in the cost ledger (6 real calls in total).
- The replay tests serve these bodies against a different seeded case (real DB, order 3164); only the recorded model behaviour is reused, so the (b) revision is accepted or rejected by the hard rules of the replay case, not of the recording case.
