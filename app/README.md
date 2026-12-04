# Hardware Service Decision Copilot - app

Next.js 16 (App Router, TypeScript strict, Tailwind v4, ESLint, `src/` layout, npm) scaffolded with `create-next-app@16`. Architecture: `../docs/ADR/000-main-architecture.md`, frontend: `../docs/ADR/004-frontend.md`.

## Commands

Run from this folder (`app/`):

```powershell
npm run dev     # http://localhost:3000
npm run build
npm run lint
npx tsc --noEmit
```

Stack-specific agent rules live in `AGENTS.md`. Never commit `.env*` files; credentials stay server-side.

## Course checklist

Original course checklist, ticked only for items completed by scaffold task T01.

### Project setup
- [x] Choose framework (Next.js, Express+Vite, Mastra, other) — record in ADR
- [x] Initialize project (e.g. `npx create-next-app@latest` or equivalent)
- [x] TypeScript config (`tsconfig.json`)
- [x] Package manager chosen (npm / pnpm / bun)

### Code quality
- [x] ESLint config (`eslint.config.js`)
- [ ] Prettier config (`.prettierrc`, `.prettierignore`)
- [ ] `.editorconfig` (optional but recommended)

### Testing
- [ ] Unit/integration test runner (Vitest / Jest) — packages installed, config in T02
- [ ] E2E test runner (Playwright) — packages installed, config in T02
- [ ] Test setup file (e.g. `test-setup.ts` with Testing Library matchers)

### Environment
- [ ] `.env.example` with required env vars (API keys, ports)
- [ ] `.env` created locally (gitignored)
- [x] `.gitignore` (node_modules, .env, build output, etc.)

### AI integration
- [x] Vercel AI SDK (`ai` package) or equivalent
- [ ] API route / endpoint for chat
- [ ] Model configuration (provider, model name, API key from env)

### Design
- [ ] Design tokens (`../assets/design-tokens.json`)
- [x] Tailwind CSS or equivalent
- [ ] Logo and favicon (`../assets/`)
- [ ] Design system doc (`../docs/design-guidelines.md`)

### Documentation
- [ ] PRD (`../docs/PRD.md`)
- [ ] ADRs (`../docs/ADR/`)
- [ ] AGENTS.md in `app/` with stack-specific rules

## Notes

- Don't create config files manually if the boilerplate provides them — it leads to conflicts.
- Let the agent research and recommend the right boilerplate based on the ADR decisions.
- Keep this folder organized: separate routes, components, domain logic, and tests.
