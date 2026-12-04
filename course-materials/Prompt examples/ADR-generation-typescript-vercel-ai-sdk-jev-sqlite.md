> Wariant ADR do [PRD-electronics-returns-jev-sql-app.md](PRD-electronics-returns-jev-sql-app.md):
> TypeScript + Vercel AI SDK jak w [ADR-generation-typescript-vercel-ai-sdk.md](ADR-generation-typescript-vercel-ai-sdk.md),
> plus baza SQLite z danymi z `course-materials/exercise-data/`, model decyzyjny Jev i baza wiedzy
> z kart produktów. Backend w Javie: połącz ten prompt z
> [ADR-generation-java-openai-sdk-angular-material.md](ADR-generation-java-openai-sdk-angular-material.md)
> i użyj H2 (`exercise-data/load-h2.sql`) zamiast SQLite.

/write-adr create ADR documents based on @docs/PRD.md

Make research how to implement functionalities from PRD using the below libraries:
https://github.com/vercel/ai
https://ai-sdk.dev/docs

Also evaluate these options I am considering, compare them with the above and say which ones fit this PRD best and why:
- https://chat-sdk.dev/ (ready chat app template built on the AI SDK)
- https://openrouter.ai/docs/api_reference/responses/overview (OpenRouter Responses API)
- https://openrouter.ai/docs/guides/community/vercel-ai-sdk (OpenRouter provider for the Vercel AI SDK)

Read each link before deciding. Prefer the current patterns from these docs over what you remember: they may be newer than your training data.

Use Context7 MCP (`/vercel/ai`) to get the CURRENT documentation - do not rely on your training data.

Research streaming (streamText + useChat), multimodal input (image upload analyzed by a multimodal LLM) and tool calling (read-only tools for the chat agent). Recommend one approach based on research data.
You should use endpoints from OpenRouter that are specified with example ENV keys in @.env.example
Docs from OpenRouter: https://openrouter.ai/docs

Decision model (Jev, System One) - research and decide how the backend calls it:
- https://openrouter.ai/docs/guides/community/jev-tutorial (Decisions API on OpenRouter)
- https://openrouter.ai/docs/guides/community/typesafe-sdk (TypeSafe SDK with OpenRouter as base URL)
- https://docs.typesafe.ai/llms.txt (TypeSafe docs index: question types choice/noul/score, probabilities, limits)
Compare the plain Decisions API call with the TypeSafe SDK and recommend one. Pin the model version (`typesafe/jev-1.13`), keep probability thresholds in configuration, define the exact questions and the compact case state sent to Jev, and explain which judgments stay in code (dates, numbers, hard rules) and why. Jev uses the same OpenRouter API key as the LLM.

Database - our data is in `course-materials/exercise-data/` (schema.sql, CSVs, loaders; read its README):
- Choose the SQLite driver for Next.js on Windows Server without build tools: built-in `node:sqlite` vs `better-sqlite3` (native module). Check the Node version on this machine.
- Seed strategy: import the provided CSVs with the existing loader into a local database file; the database file stays out of Git.
- Schema for the app's own tables (cases, rule results, Jev judgments, final decisions, analytics audit log) and how migrations are run.
- Read-only access for the chat agent and the analytics tools enforced in code: a separate read-only connection, single SELECT validation, enforced row limit, timeout, audit log. Only the case repository writes, through its own connection.
- Indexes needed for the agent's lookups and the analytics questions (schema.sql has none on purpose); show the query plan before and after.
- Text-to-SQL for the support manager vs predefined parameterized queries: recommend one for this PoC and explain the risks.

Knowledge base (12 product cards in `exercise-data/kb/`): compare full-context injection of the relevant card, SQLite FTS5 full-text search, and a small local embedding model with vector search in SQLite. Recommend the simplest option that meets the PRD for 12 cards and state at what knowledge-base size the next option becomes worth its cost.

Testing strategy: unit tests for the rules and the SQL guard, integration tests for the decision pipeline with recorded LLM and Jev responses, the labelled evaluation set from the PRD run against the real models, and E2E for one complaint, one return and one blocked `DROP TABLE` attempt.

Use Next.js (App Router) with TypeScript strict mode. Research and explain in ADR the best way to initialize this project - remember: we start from an EMPTY app and the agent initializes the template itself.

For the chat UI research ready-to-use components that support streaming out of the box (e.g. AI SDK UI / AI Elements, assistant-ui). ADR should also explain how to combine them with our backend routes and the OpenRouter models, and how the decision flow (formularz -> analiza zdjęcia -> reguły -> Jev -> decyzja LLM -> czat) maps to endpoints and components. Include a Mermaid sequence diagram of this flow.
