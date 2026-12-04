# Recordings

Real captures of external HTTP exchanges, made with `npm run record -- <fixture>` (`app/scripts/record.mjs`,
library in `app/src/server/testing/recorder/`). Inputs are synthetic. Each file holds `capturedAt`, `target`,
`service`, `serviceVersion`, `model` (returned snapshot), the sanitized `request`, `status`, response `headers`
(minus `date` and `set-cookie`), `body`, `latencyMs` and `costUsd`. The API key never reaches a file and image bytes
are replaced by `{ sha256, bytes }` (ADR-005 §4, TAC-005-04). Refresh when the model, prompt version or Jev version changes.

| File | Date (UTC) | Target | Request summary | Model snapshot | Status |
|---|---|---|---|---|---|
| `jev-complaint-ok.json` | 2026-12-04 | `https://openrouter.ai/api/alpha/decisions` | Synthetic complaint: Nexon X15 laptop, battery issue, within warranty, no known issue documented, image description without damage, 4 questions in one request, built by `buildJevRequest` (re-recorded at G1 after removing the undocumented `options` arrays; choice options are the `criteria` keys) | `typesafe/jev-1.13-20260917` | 200 |

## Gaps

- **No 429 or 529 was observed.** They were deliberately not provoked. Per the TypeSafe/OpenRouter docs, both are
  retryable: retry with backoff. `Retry-After` is not documented for this endpoint, so check the header empirically
  when a real 429/529 occurs. The 200 response above exposes `Retry-After` in `access-control-expose-headers` but
  carries no rate-limit headers. The error-path integration tests must build their 429/529 stubs from the docs and mark
  them as such (ADR-005 §4).
- No Jev 400 exchange was captured. The first T09 call sent extra `options` arrays and the API accepted them; at G1 they were removed to match the documented contract and the recording was replaced.
- Cost: `usage.cost` is `0` (BYOK); the upstream cost is in `usage.cost_details.upstream_inference_cost`.
