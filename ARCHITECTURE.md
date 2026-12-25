# OFFHOUR — Architecture & Ownership Runbook

## Scope (approved)
Monorepo (pnpm workspaces):
- `apps/web` — Next.js App Router (Antigravity: UI, layouts, 3D/R3F, garment rail, responsive design)
- `apps/api` — Fastify + TypeScript + Zod (backend/full-stack engineer: DB, auth, APIs, cart, orders, checkout, admin)
- `packages/shared` — Zod schemas = single source of truth API contracts + inferred TS types
- `packages/db` — Prisma schema, migrations, seed

Datastore: PostgreSQL 17 (local Homebrew service on `localhost:5432`). No Docker required for dev.
Market/payments Phase 3: India, INR + Razorpay (provider abstraction behind interface).
No domain/deploy assumptions. All development on `localhost`.

## Ownership rules
- Backend engineer may NOT modify `apps/web/**` without Antigravity coordination.
- Antigravity may NOT modify `apps/api/**`, `packages/db/**`, `packages/shared/**`.
- Contract changes proposed in `packages/shared` first; frontend consumes inferred types only.
- Money stored as integer minor units (paise) + currency code; never float.
- Frontend payment-success callbacks are never trusted; webhook signature verification required.

## Local runbook
```
cp .env.example .env
pnpm install
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm -r run dev
```
- API: `http://localhost:4000` (docs at `/docs`, dev only)
- Web: `http://localhost:3000`

## Verification gates (each phase)
`pnpm install && pnpm db:migrate && pnpm db:seed && pnpm typecheck && pnpm lint && pnpm test && pnpm build`

## Databases
- `offhour_dev` — local dev
- `offhour_test` — integration tests (vitest)
