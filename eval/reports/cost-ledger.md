# Cost ledger

Real API usage during development, evaluation and recording.

| Date | Task | Service | Model | Calls | Cost USD | Notes |
|---|---|---|---|---|---|---|
| 2026-12-04 | T09 | OpenRouter Decisions API alpha | typesafe/jev-1.13-20260917 | 1 | 0.000047 | `usage.cost` = 0 (BYOK); upstream inference cost 0.000047376. 1128 in / 129 out tokens, 535 ms. Recording `jev-complaint-ok` |
| 2026-12-04 | G1 | OpenRouter Decisions API alpha | typesafe/jev-1.13-20260917 | 1 | 0.000047 | Re-record after removing the undocumented `options` array (choice options = `criteria` keys). `usage.cost` = 0 (BYOK); upstream 0.000047376. Replaces `jev-complaint-ok` |
| 2026-12-04 | T10 | OpenRouter Decisions API alpha | typesafe/jev-1.13 (request model; none returned) | 1 | 0 | Deliberately invalid request (empty `questions`) for the 400 capture; rejected with HTTP 400 before inference, no usage reported. Recording `jev-400-invalid` |
| 2026-12-04 | T11 | OpenRouter chat completions (vision step) | openai/gpt-6-luna | 2 | 0.001328 | One complaint (laptop-1) and one return (phone-1) image analysis via `node --conditions=react-server scripts/record-vision.mjs`. `usage.cost` = 0 (BYOK); upstream 0.00070905 (3525 in / 537 out, 10.2 s) + 0.0006193 (2043 in / 728 out, 12.5 s). Recordings `vision-complaint`, `vision-return` |
| 2026-12-04 | T12 | OpenRouter chat completions (agent step) | openai/gpt-6-luna | 2 | 0.001828 | One complaint (Nexon X15, screen defect, laptop-1 analysis) and one return (Pixelon P9 Pro, changed mind, phone-1 analysis) proposal via `node --conditions=react-server scripts/record-agent.mjs`, reasoning effort medium. `usage.cost` = 0 (BYOK); upstream 0.00088055 (3813 in / 808 out, 8.5 s) + 0.00094793 (3352 in / 1058 out, 10.9 s). Recordings `agent-complaint`, `agent-return` |
| 2026-12-04 | T15 | OpenRouter chat + Decisions API | openai/gpt-6-luna, typesafe/jev-1.13-20260917 | 3 | 0.001306 | Runtime check: one real `analyze` (image 0.000248, jev 0.000055, agent 0.001004; BYOK upstream). UI stream saved as `app/tests/fixtures/captures/ui-stream-analyze.json` |
