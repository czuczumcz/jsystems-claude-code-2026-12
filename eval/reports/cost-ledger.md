# Cost ledger

Real API usage during development, evaluation and recording.

| Date | Task | Service | Model | Calls | Cost USD | Notes |
|---|---|---|---|---|---|---|
| 2026-12-04 | T09 | OpenRouter Decisions API alpha | typesafe/jev-1.13-20260917 | 1 | 0.000047 | `usage.cost` = 0 (BYOK); upstream inference cost 0.000047376. 1128 in / 129 out tokens, 535 ms. Recording `jev-complaint-ok` |
| 2026-12-04 | G1 | OpenRouter Decisions API alpha | typesafe/jev-1.13-20260917 | 1 | 0.000047 | Re-record after removing the undocumented `options` array (choice options = `criteria` keys). `usage.cost` = 0 (BYOK); upstream 0.000047376. Replaces `jev-complaint-ok` |
