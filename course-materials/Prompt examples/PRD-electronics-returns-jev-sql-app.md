> Przykładowy brief: symuluje opis funkcjonalności aplikacji od klienta albo nasz własny pomysł na aplikację. Wklej go do `/write-prd`.

> Trzy warianty PRD tej samej aplikacji:
> - [PRD-electronics-returns-complains-app.md](PRD-electronics-returns-complains-app.md) - podstawowy: formularz, zdjęcie, decyzja LLM, czat.
> - **Ten plik** - ta sama ścieżka użytkownika, ale decyzja oparta na danych z `course-materials/exercise-data/` (zamówienia, historia klienta, karty produktów) i trójwarstwowa: reguły w kodzie -> model decyzyjny Jev -> LLM. Dodatkowo panel analityczny SQL dla kierownika serwisu.
> - [PRD-analytics-SQL-module-returns-app.md](PRD-analytics-SQL-module-returns-app.md) - sam moduł analityczny SQL jako rozszerzenie gotowej aplikacji.
>
> ADR do tego wariantu: [ADR-generation-typescript-vercel-ai-sdk-jev-sqlite.md](ADR-generation-typescript-vercel-ai-sdk-jev-sqlite.md).
> Plan implementacji bez zmian: [Plan-SubAgents-matrix-dependency-map.md](Plan-SubAgents-matrix-dependency-map.md).

We are creating a proof of concept (PoC) of a product called **"Hardware Service Decision Copilot"** for an electronics retailer with its own service centre. We need a system that helps our customer support and hardware service teams decide how to handle complaints and returns faster and more consistently, based on our real order data and product knowledge, and that helps our support manager see where the problems come from.

Our data is provided in the repository, do not generate new data: `course-materials/exercise-data/` (see its README):
- `csv/` + `schema.sql`: 60 products, 800 customers, about 5000 orders from 2024-07 to 2026-06, order items, and about 435 past complaints and returns with their decisions. The loaders there create a local SQLite database `lab.db` (`load-sqlite.mjs` uses the built-in `node:sqlite`, no npm install).
- `kb/*.md`: product cards for 12 products with specifications, warranty and return terms, and a "Znane problemy" (known issues) section.
- The past decisions in `complaints` are not a reliable reference (they were made inconsistently); do not use them as ground truth for our rules.
- The sample data ends on 2026-06-30. The app uses a configurable business date (default 2026-07-01) for every date calculation.

Our company rules (create two short documents based on the kb cards: returns policy and complaints policy, injected into the prompts as rules to follow):
- Consumer return within 14 days of purchase without giving a reason; the device without signs of use, complete, in the original box.
- Warranty 24 months; mechanical damage caused by the user is not covered.
- A complaint that matches a known issue from the product card qualifies for repair or replacement under warranty.

The application operates first as a form and then as a chat-based interface. The user journey of the support agent follows this flow:
- User starts with a form asking for:
  - If this is complaint or return (select from a predefined list - 2 options)
  - Order number (optional text input; when given, the backend loads the order, product, purchase date and this customer's earlier complaints from the database and shows a warning when the form disagrees with the order data)
  - Type of electronics equipment (select from the product categories in our data)
  - Name / Model of the equipment (text input)
  - Date of purchase (date picker)
  - Reason for the complaint or return (description, textarea - obligatory for complaints)
  - upload of one image of the equipment showing its condition (required, showing either that it's not damaged for return or the damage type for complaints. BE should handle image compression before sending to multimodal LLM)
- After submitting, the image is sent to the backend and then to the multimodal LLM for analysis (provide different prompts for complaint = judge if damaged and how and what could cause it, and return scenarios = judge if not damaged and if it could be returned and sold again, so no signs of usage)
- The decision is made in three layers, each with a clear responsibility:
  - **Rules in code** (deterministic): the order exists and is completed, days since purchase, return window, warranty period, and whether the product card lists a known issue. Code computes every date and number; no model does arithmetic or date comparisons.
  - **Decision model Jev** (`typesafe/jev-1.13` through OpenRouter, the same API key as the LLM): it gets a compact case summary (form description, image description, the matching known-issue text and a short customer history) and returns typed judgments with probabilities:
    - does the reported problem match a known issue of this product (yes/no)
    - does the image suggest damage caused by the user (yes/no)
    - recommended decision (accept / reject / partial refund)
    - next step (decide automatically / send to a human / ask the customer for more information)
    
    Code applies configurable probability thresholds: a hard rule always wins, and a low-confidence judgment goes to a human. Jev never makes the final decision alone.
  - **Agent (powered by thinking LLM)**: takes the rule results, the Jev judgments, the image description, the form data and the company rules, and returns the decision proposal with clear justification that cites the rule and the known issue it used (separate prompts for the return scenario and the complaint scenario). The justification must be consistent with the rules and the Jev judgments; when they disagree, the agent explains the conflict and sends the case to a human.
- User gets a response with the decision and clear justification from the agent as a first message from the system on the chat interface (first chat bubble, with greetings, decision, explanation and next steps explained - nicely formatted). A small panel next to the chat shows the rule results and the Jev judgments with their probabilities, so the support agent sees why.
- User can interact with the agent on the chat interface, submitting additional information or asking questions, talking with the agent (agent should have full conversation history with data from the form, image description, rule results, Jev judgments and first message containing the decision and clear justification). The agent may use read-only tools: look up the order, look up the customer's complaint history, search the product cards.
- The support agent confirms or overrides the decision with one click.
- Save in DB every case with the form data, image description, rule results, Jev answers with probabilities, the agent's proposal, the final decision and `decision_source` (ai or human). The app starts producing its own data.
- Quality: an evaluation set of at least 30 labelled cases (`eval/cases.jsonl`: case data, expected decision, reason) written from the company rules, covering every reason category, known issues, edge dates (day 14 and 15, month 24 and 25), damage caused by the user and a prompt-injection attempt in the description. Tests run the pipeline on the set and report errors per category; the Jev thresholds are tuned on this set.
- Optional (to add later as additional features):
  - **Support manager analytics**: a separate chat page where the support manager asks questions in Polish ("Który dostawca ma rosnącą liczbę reklamacji?", "Ile zwrotów Nexon X15 w ostatnim kwartale i ile uznano?"). The agent generates SQL, runs it and answers with a short summary, a table and, on request, the executed SQL. When the period is ambiguous ("ostatnio"), it asks a clarifying question.
  - Guardrails for analytics enforced in code, not in the prompt: read-only connection, a single SELECT statement only, enforced row limit, query timeout, and an audit log of every executed query with the chat session ID. On an SQL error the agent may correct the query up to 2 times.
  - Override statistics: how often humans changed AI decisions, in which categories and products.

Out of scope: login and roles, payments, e-mails to customers, BI dashboards, editing data from the chat, connecting to any production or external database.

The PRD must mark the MVP (form, image analysis, rules, Jev step, first message, chat) and the later features as separate phases.

A separate ADR document will cover architectural details and technology choices; focus this PRD on functionality, the decision pipeline, system behavior, UX, and UI.
