# Ledger Engine — Complete Setup, Deployment, Troubleshooting & Demo Guide

This document captures the full end-to-end journey of building, fixing, testing, and deploying the **Ledger Engine** API (`Node.js + TypeScript + Express 5 + PostgreSQL + Neon + Render`), including every error encountered along the way, why it happened, how it was resolved, and how to demo this API with open-source projects.

---

## 1. Purpose, Domain & Interview Value

### What Problem This Project Solves
A naive balance update (`UPDATE accounts SET balance = balance - 100`) fails in real financial systems:
1. **Race conditions**: Two concurrent withdrawals read the same balance and both succeed, overdrawing the account.
2. **Duplicate charges**: Network timeouts cause client retries that execute the same payment twice.
3. **Silent tampering / drift**: An `UPDATE` or `DELETE` on historical records makes money appear or vanish with no audit trail.

**Ledger Engine** solves all three:
* Every amount is stored as integer minor units (`BIGINT` paise, never floating point).
* Every movement of money records balanced `DEBIT` and `CREDIT` rows (`SUM(DEBIT) == SUM(CREDIT)`) inside a single ACID database transaction (`withTransaction`).
* Multi-account operations lock rows via `SELECT ... FOR UPDATE` in ascending `account.id` order to eliminate race conditions and deadlocks.
* `POST /transfers` requires an `Idempotency-Key` header, locking the key row `FOR UPDATE` so retries and simultaneous duplicates execute at most once (`422` if reused with a different body).
* A PostgreSQL trigger (`ledger_entries_immutable`) blocks `UPDATE` and `DELETE` on `ledger_entries`.
* `GET /admin/reconcile` independently verifies global ledger balance and per-account integrity.

### Target Domains
* **Fintech & Wallets**: Digital wallets, neo-banks, remittance, UPI/card settlement ledgers.
* **Marketplaces & Gig Platforms**: Escrow holds, seller/driver payouts, refunds, split settlements.
* **E-Commerce & SaaS**: Store credits, gift cards, loyalty balances, prepaid usage/credit ledgers.

---

## 2. How the Project Runs (CLI vs. GUI)

This is a headless **REST API backend** (no built-in browser frontend):
* **Shell / PowerShell**: Run database migrations (`npm run migrate:up`), seed demo users (`npm run seed`), start the dev server (`npm run dev`), and execute Jest unit/integration tests (`npm test`).
* **Thunder Client (VS Code) / Postman**: GUI HTTP clients to log in, create accounts, deposit, transfer, paginate history, and call `/admin/reconcile` (import [`docs/postman_collection.json`](./postman_collection.json)).
* **DBeaver / `psql`**: Inspect live tables (`users`, `accounts`, `transactions`, `ledger_entries`, `idempotency_keys`) and verify triggers and constraints.

---

## 3. End-to-End Setup & Deployment Procedure

### Step A — Environment Configuration (`.env`)
Copy `.env.example` to `.env` (never commit `.env` to Git):
* `PORT`, `NODE_ENV`
* Local Postgres (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`) or cloud `DATABASE_URL` / `DATABASE_URL_UNPOOLED`
* `TEST_DATABASE_URL` pointing to `ledger_engine_test`
* `JWT_SECRET` (32+ characters in production), `JWT_EXPIRES_IN=15m`
* `DAILY_TRANSFER_LIMIT_MINOR=10000000` (minor units per UTC day per account)

> **Rule**: If your database password contains reserved URL characters (such as `@`, `#`, `/`, `:`), URL-encode them inside `DATABASE_URL` / `TEST_DATABASE_URL` (for example, `@` becomes `%40`).

### Step B — Local PostgreSQL Databases & Migrations
1. Create two PostgreSQL databases (`ledger_engine` and `ledger_engine_test`) via DBeaver or `psql`.
2. Run migrations on both:
   ```powershell
   npm run migrate:up
   npm run migrate:test
   ```
3. *(Optional)* Seed demo `ADMIN` (`admin@ledger.local`) and `CUSTOMER` (`alice@ledger.local`) users plus `ACCT-ALICE-01`:
   ```powershell
   npm run seed
   ```

### Step C — Automated Testing
```powershell
npm run test:unit         # Fast unit tests (no DB required)
npm run test:integration  # Live Postgres concurrency, locking, idempotency & trigger tests
npm test                  # Runs all 5 suites (23 tests) sequentially (--runInBand)
```

### Step D — Cloud Database Setup with Neon
1. Install and sign in with the Neon CLI (`neon login`), then link the repository to your Neon project:
   ```powershell
   neon init -y --agent antigravity --org-id <your-org-id> --project-id <your-project-id>
   ```
   This creates `neon.ts`, adds `.neon` to `.gitignore`, and pulls `DATABASE_URL` and `DATABASE_URL_UNPOOLED` into `.env`.
2. Run migrations and seed against Neon:
   ```powershell
   npm run migrate:up
   npm run seed
   ```
   (`scripts/migrate.js` automatically prefers `DATABASE_URL_UNPOOLED` so `node-pg-migrate` advisory locks do not pass through a transaction pooler.)

### Step E — API Deployment on Render
Configured via [`render.yaml`](../render.yaml):
* **Build Command**: `npm ci && npm run build`
* **Start Command**: `npm run migrate:up && npm start`
* **Health Check Path**: `/health`
* **Environment Variables**: `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN=15m`, `DAILY_TRANSFER_LIMIT_MINOR=10000000`.
* **Live Verification**: `GET https://<your-app>.onrender.com/health` returns `200 OK` with `{"status":"OK","db":"connected","requestId":"..."}`.

---

## 4. Errors Encountered & Troubleshooting Log

Every real issue hit during setup, testing, and deployment—along with why it happened and how it was fixed:

| # | Error / Symptom | Root Cause | Fix Applied |
| :--- | :--- | :--- | :--- |
| **1** | Duplicate `ledger_entries` migration (`1796564220869_add-ledger-entries-table.js`) and stale entry in `schema_migrations` | Two migration files called `createTable("ledger_entries")`. A fresh DB failed with `relation "ledger_entries" already exists`, and the existing `ledger_engine` DB still had the deleted migration name recorded in `schema_migrations`. | Deleted the duplicate migration file, cleared the stale row from `schema_migrations` in `ledger_engine`, and ran `npm run migrate:up` + `npm run migrate:test`. |
| **2** | System `"cash"` account blocked by `CHECK (balance >= 0)` | `1796581096552_add-ledger-constraints.js` required `balance >= 0` on every row in `accounts`. Under double-entry accounting, funding a deposit debits `SYS-CASH-INR`, making its balance negative. | Replaced the constraint in `1796590000001_add-users-and-account-fields.js` with `CHECK (is_system = true OR balance >= 0)`. |
| **3** | `tsc` & `ts-jest` errors (`TS5107` / `TS5108` `moduleResolution=node10`, `NodeNext` mismatch, `outDir` warning) | `package.json` used `"type": "commonjs"` while `tsconfig.json` had `"module": "NodeNext"` without `.js` import extensions; TypeScript 6 deprecated/removed `moduleResolution=node`; `jest.config.ts` failed under CommonJS and `ts-jest` errored on `noEmit: true` without explicit `tsconfig.test.json`. | Standardized `tsconfig.json` to `"module": "commonjs"` without `moduleResolution: node`, replaced `jest.config.ts` with `jest.config.js`, and added `tsconfig.test.json` for Jest & test type-checking. |
| **4** | Render build failed: `TS2688: Cannot find type definition file for 'jest' / 'node'` and `TS5108` | Render runs `npm ci` with `NODE_ENV=production`, skipping `devDependencies` (`typescript`, `@types/node`, `@types/*`, `node-pg-migrate`). Also `tsconfig.json` included `"jest"` in `types` and `"moduleResolution": "node"`. | Moved `typescript`, `node-pg-migrate`, and runtime `@types/*` into `dependencies` in `package.json`, removed `"jest"` and `"moduleResolution"` from `tsconfig.json`, and used `npx --no-install node-pg-migrate` in `scripts/migrate.js`. |
| **5** | `'$login' is not recognized as an internal or external command` in Windows terminal | Running PowerShell variables (`$login = Invoke-RestMethod ...`) inside Windows Command Prompt (`cmd.exe`) instead of PowerShell. | Switched into PowerShell (`powershell`) before running PowerShell commands, or used Thunder Client / Postman GUI. |
| **6** | Skipped `id = 2` in `accounts` (`1, 3, 4, 5...`) | PostgreSQL `BIGSERIAL` increments the sequence **before** evaluating `ON CONFLICT (account_number) DO NOTHING`. When `seed.ts` ran its safety insert for `SYS-CASH-INR`, sequence `#2` was consumed and discarded because `id = 1` already existed. | Normal PostgreSQL sequence behavior—never assume contiguous IDs in Postgres. |
| **7** | Multiple `POST /accounts` calls created separate IDs (`5`, `6`) for the same user | `users.email` is `UNIQUE`, whereas `accounts` intentionally allows one user (`user_id = 2`) to own multiple bank accounts (e.g., Savings, Spending). Authentication uses the JWT (`sub = 2`) to bind each new account to `user_id = 2`. | Expected multi-account banking behavior. *(Future enhancement: add optional `Idempotency-Key` support on `POST /accounts` if duplicate-click protection is desired.)* |
| **8** | Neon connection warning / migration lock considerations | Neon provides both a pooled `DATABASE_URL` and a direct `DATABASE_URL_UNPOOLED`. Schema migrations use session-level advisory locks that belong on direct connections. | Updated `scripts/migrate.js` to prefer `DATABASE_URL_UNPOOLED` when present, falling back to `DATABASE_URL`. |

---

## 5. Testing Workflow in Thunder Client (Step-by-Step)

Base URL (live): `https://ledger-engine-kv0y.onrender.com` *(or `http://localhost:3000` locally)*

1. **Login (`POST /auth/login`)**: Send `{"email":"alice@ledger.local","password":"CustomerPass123!"}` -> copy `"token"`.
2. **Create Two Accounts (`POST /accounts`)** *(Auth: Bearer `<token>`)*: Send `{"ownerName":"Alice Savings","currency":"INR"}` twice to get two account IDs (e.g., `fromAccountId` and `toAccountId`).
3. **Deposit (`POST /accounts/:id/deposit`)** *(Auth: Bearer `<token>`)*: Send `{"amount":50000,"description":"Salary deposit"}` (credits customer account, debits `SYS-CASH-INR`).
4. **Transfer (`POST /transfers`)** *(Auth: Bearer `<token>`, Header `Idempotency-Key: demo-tx-1`)*: Send `{"fromAccountId":<id1>,"toAccountId":<id2>,"amount":15000}`.
   * Re-send the **exact same request** with the same `Idempotency-Key` -> returns the stored `201` response with header `X-Idempotent-Replay: true` without moving money again.
   * Change `"amount"` while keeping `Idempotency-Key: demo-tx-1` -> returns `422 IDEMPOTENCY_KEY_MISMATCH`.
5. **Transaction History (`GET /accounts/:id/transactions?page=1&limit=20`)** *(Auth: Bearer `<token>`)*: Shows paginated `DEBIT`/`CREDIT` entries.
6. **Admin Reconciliation (`GET /admin/reconcile`)**: Login as `admin@ledger.local` (`AdminPass123!`) and call `/admin/reconcile` -> returns `"balanced": true` and `"discrepancies": []`.

---

## 6. Open-Source Projects Where You Can Demo This API

If you want to showcase **Ledger Engine** inside a real-world app or portfolio demo (rather than showing only API JSON responses), these open-source architectures/projects fit naturally:

### A. Headless E-Commerce & Multi-Vendor Marketplaces (Store Credits, Wallet & Vendor Payouts)
1. **MedusaJS (`medusajs/medusa`)** — Node.js / TypeScript headless commerce engine.
   * *How to demo*: Create a custom Medusa `WalletService` / fulfillment hook that calls `POST /accounts` when a customer registers, `POST /accounts/:id/deposit` on refunds/store-credit top-ups, and `POST /transfers` to split order payments from a buyer/escrow account to vendor accounts.
2. **Saleor (`saleor/saleor` + `saleor/saleor-app-template`)** — GraphQL commerce platform with webhook-driven Saleor Apps (Next.js/Node).
   * *How to demo*: Build a small Saleor App listening to `ORDER_PAID` / `ORDER_REFUNDED` webhooks and forwarding settlement/credit entries to your Ledger Engine API with `Idempotency-Key: saleor-event-<id>`.
3. **Bagisto (`bagisto/bagisto`)** — Open-source e-commerce & multi-vendor marketplace framework where sellers earn balances and request payouts.

### B. Open-Source Fintech, Wallet & Neobank Reference Apps (Frontend + Ledger Demo)
1. **Full-Stack Ledger Wallet (`nachiket-more99/ledger-wallet`)** — React + Tailwind wallet & admin UI pattern; you can adapt its frontend patterns to point straight at your Ledger Engine endpoints (`/auth/login`, `/accounts`, `/transfers`, `/admin/reconcile`).
2. **Zenith Ledger v2 (`jeetburman/Zenith_Ledger_v2`)** — Next.js + Tailwind digital wallet UI for user balances, P2P transfers, and transaction feeds.
3. **PayLedger Platform (`AliEmre007/payledger-platform`)** — Reference wallet + merchant payout + reconciliation architecture; great comparison for explaining modular monolith vs. microservice ledger APIs in interviews.

### C. Payment Orchestration & Gateway Integrations
1. **Hyperswitch (`juspay/hyperswitch`)** — Open-source payment router.
   * *How to demo*: Hyperswitch handles external card/UPI gateway routing, while **Ledger Engine** serves as the internal source-of-truth wallet/settlement ledger triggered when Hyperswitch emits a `payment_succeeded` webhook.

### D. Fastest 1-Weekend Portfolio Demo Idea
Pair this live Render API (`https://ledger-engine-kv0y.onrender.com`) with a lightweight **Next.js / React "Fintech Wallet + Admin Auditor" UI** (or Medusa storefront plugin) that has:
* **Customer tab**: Balance card, Deposit button, Transfer form (auto-generating `Idempotency-Key` UUIDs + a **"Simulate Double-Click / Retry"** button showing `X-Idempotent-Replay: true`), and paginated statement table.
* **Admin tab**: **"Run Reconciliation"** button (`GET /admin/reconcile`) + a **"Run 50x Race Test"** demo trigger showing zero overdraws.
