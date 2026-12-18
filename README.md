# Ledger Engine (Node.js + TypeScript + PostgreSQL)

A bank-grade, double-entry financial ledger API built with TypeScript, Express 5, and raw `pg` SQL on PostgreSQL.
Every monetary amount is stored in integer minor units (paise, `BIGINT`), never floating-point numbers.
Concurrent transfers are serialized with deterministic `SELECT ... FOR UPDATE` lock ordering to prevent overdraws and deadlocks.
Idempotency keys guarantee safe retries and prevent duplicate charges even under simultaneous requests.
An append-only database trigger on `ledger_entries` and an admin reconciliation endpoint ensure zero silent balance drift.

---

## Bank-Grade Rules

1. **Integer minor units only**: All amounts and balances are `BIGINT` minor units (e.g., `10000` = ₹100.00). Floats are rejected.
2. **Append-only ledger**: `ledger_entries` rows cannot be updated or deleted (enforced by a PostgreSQL `BEFORE UPDATE OR DELETE` trigger). Mistakes are corrected with new entries.
3. **Zero-sum invariant**: Every transaction enforces `SUM(DEBIT) == SUM(CREDIT)` before any SQL write.
4. **Deadlock-free pessimism**: Multi-account operations lock rows via `SELECT ... FOR UPDATE` in ascending `account.id` order.
5. **Exact-once transfers**: `Idempotency-Key` rows are locked `FOR UPDATE` inside the transfer transaction so simultaneous duplicates serialize cleanly.

---

## Architecture

```mermaid
flowchart LR
  Client[Client / Postman] -->|HTTPS + JWT + Idempotency-Key| Express[Express 5 API]
  Express --> ReqId[Request-ID & Structured Logger]
  ReqId --> Auth[JWT Auth & RBAC Middleware]
  Auth --> Routes[Auth / Accounts / Transfers / Admin]
  Routes --> Services[Ledger, Transfer, Reconciliation Services]
  Services -->|BEGIN / FOR UPDATE / COMMIT| PG[(PostgreSQL 16+)]
  PG -->|Immutability Trigger| Entries[(ledger_entries)]
```

### Entity Relationship Diagram

* Initial ER diagram: [`docs/Ledger Engine ER Diagram.drawio.png`](./docs/Ledger%20Engine%20ER%20Diagram.drawio.png)
* Lock ordering design note: [`docs/lock-ordering.md`](./docs/lock-ordering.md)
* Complete setup, deployment, troubleshooting & OSS demo guide: [`docs/setup-deployment-and-troubleshooting.md`](./docs/setup-deployment-and-troubleshooting.md)
* Postman collection: [`docs/postman_collection.json`](./docs/postman_collection.json)

**Core Tables**
* `users` (`id`, `email`, `password_hash`, `role` [`CUSTOMER` | `ADMIN`], `created_at`)
* `accounts` (`id`, `account_number`, `user_id`, `owner_name`, `balance` `BIGINT`, `currency`, `status`, `is_system`, `created_at`)
* `transactions` (`id`, `type`, `amount`, `status`, `description`, `idempotency_key`, `failure_reason`, `initiated_by`, `created_at`)
* `ledger_entries` (`id`, `transaction_id`, `account_id`, `entry_type` [`DEBIT` | `CREDIT`], `amount` `BIGINT`, `created_at`) — protected by `ledger_entries_immutable` trigger
* `idempotency_keys` (`key`, `request_hash`, `status`, `response_status`, `response_body`, `created_at`)

---

## Tech Stack

* **Runtime**: Node.js 20+ / TypeScript 6
* **Web Framework**: Express 5, Zod 4, Helmet, CORS
* **Database**: PostgreSQL 16+ (`pg` with raw parameterized SQL, `node-pg-migrate`)
* **Auth**: `jsonwebtoken` (short-lived JWT), `bcrypt`
* **Testing**: Jest 30, `ts-jest`, Supertest
* **CI/CD**: GitHub Actions (`.github/workflows/ci.yml`), Render (`render.yaml`) / Railway

---

## Running Locally

### 1. Prerequisites
* Node.js 20+ (`node -v`)
* PostgreSQL 15+ running locally

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your PostgreSQL credentials:
```bash
cp .env.example .env
```

Required variables in `.env`:
```env
PORT=3000
NODE_ENV=development

DB_HOST=localhost
DB_PORT=5432
DB_NAME=ledger_engine
DB_USER=postgres
DB_PASSWORD=your_postgres_password

TEST_DATABASE_URL=postgres://postgres:your_postgres_password@localhost:5432/ledger_engine_test

JWT_SECRET=dev-super-secret-change-me-in-production-32chars
JWT_EXPIRES_IN=15m
DAILY_TRANSFER_LIMIT_MINOR=10000000
```

### 4. Create Databases & Run Migrations
Create `ledger_engine` and `ledger_engine_test` in PostgreSQL (via DBeaver or `psql`):
```sql
CREATE DATABASE ledger_engine;
CREATE DATABASE ledger_engine_test;
```

Run migrations against your development database (this also seeds the `SYS-CASH-INR` system cash account):
```bash
npm run migrate:up
```

*(Optional)* Seed demo `ADMIN` (`admin@ledger.local` / `AdminPass123!`) and `CUSTOMER` (`alice@ledger.local` / `CustomerPass123!`) accounts:
```bash
npm run seed
```

### 5. Start the Server
```bash
# Development (auto-reload)
npm run dev

# Production build & start
npm run build
npm start
```

Verify health:
```bash
curl http://localhost:3000/health
# {"status":"OK","db":"connected","requestId":"..."}
```

---

## API Endpoints

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Runs `SELECT 1` against Postgres (`200` OK / `503` disconnected) |
| `POST` | `/auth/register` | Public | Registers a `CUSTOMER` user and returns JWT |
| `POST` | `/auth/login` | Public | Authenticates user and returns short-lived JWT |
| `POST` | `/accounts` | Bearer JWT | Creates a customer account (`ACTIVE`, `INR`, `balance: 0`) |
| `GET` | `/accounts/:id` | Bearer JWT | Fetches account details (owner or `ADMIN` only) |
| `POST` | `/accounts/:id/deposit` | Bearer JWT | Credits account and debits `SYS-CASH-INR` inside a DB transaction |
| `GET` | `/accounts/:id/transactions` | Bearer JWT | Paginated ledger entries (`?page=1&limit=20`) |
| `POST` | `/transfers` | Bearer JWT + `Idempotency-Key` | Atomic peer transfer with lock ordering, daily limit, and idempotency |
| `GET` / `POST` | `/admin/reconcile` | `ADMIN` JWT | Verifies global debits == credits and per-account balance integrity |

---

## Test Cases & How to Run

### Running Tests

```bash
# 1. Run unit tests (no PostgreSQL required)
npm run test:unit

# 2. Migrate the test database and run integration + concurrency tests
npm run migrate:test
npm run test:integration

# 3. Run the entire test suite (unit + integration)
npm test
```

### Implemented Test Matrix

#### Unit Tests (`tests/unit/`)
| Test File | Test Case | What It Verifies |
| :--- | :--- | :--- |
| `ledger.test.ts` | Balanced 2-leg & multi-leg entries | `validateBalancedEntries` accepts balanced sets and computes exact `BigInt` total |
| `ledger.test.ts` | Unbalanced entries rejected | Throws `422 UNBALANCED_LEDGER_ENTRY` when debits != credits |
| `ledger.test.ts` | Invalid amounts / single-leg rejected | Throws `400 VALIDATION_ERROR` for `0`, floats, or `< 2` entries |
| `ledger.test.ts` | `postTransaction` pre-SQL guard | Unbalanced entries fail before executing any SQL query |
| `ledger.test.ts` | `postTransaction` persistence flow | Inserts `transactions`, `ledger_entries`, and applies signed balance deltas |
| `auth-and-errors.test.ts` | JWT authentication guard | Rejects missing/malformed/invalid tokens with `401`; populates `req.user` on valid JWT |
| `auth-and-errors.test.ts` | Role-based access control | `requireRole("ADMIN")` rejects `CUSTOMER` with `403 FORBIDDEN` |
| `auth-and-errors.test.ts` | Error handler JSON shape | Formats `AppError` and `ZodError` into `{ error: { code, message, requestId } }` |

#### Integration, Concurrency & Security Tests (`tests/integration/`)
| Test File | Test Case | What It Verifies |
| :--- | :--- | :--- |
| `ledger-core.test.ts` | `GET /health` | Confirms `SELECT 1` Postgres connectivity and `X-Request-Id` response header |
| `ledger-core.test.ts` | Deposit, transfer & insufficient funds | End-to-end balance updates and `422 INSUFFICIENT_FUNDS` rejection |
| `ledger-core.test.ts` | Mid-transaction failure rollback | Throwing mid-transaction leaves zero `transactions` / `ledger_entries` rows and unchanged balances |
| `ledger-core.test.ts` | **50 parallel withdrawals race test** | `50` concurrent `Promise.all` transfers from `10,000` balance allow exactly `10` (`1,000` each) and reject `40` with zero negative balance |
| `ledger-core.test.ts` | **Opposing `A->B` & `B->A` deadlock test** | `40` simultaneous bidirectional transfers complete with zero deadlocks and invariant balances |
| `idempotency-and-stress.test.ts` | 10x sequential retry | Retrying the same `Idempotency-Key` 10 times executes **1** transfer and replays stored response (`X-Idempotent-Replay: true`) |
| `idempotency-and-stress.test.ts` | Payload mismatch on key reuse | Same `Idempotency-Key` with different amount returns `422 IDEMPOTENCY_KEY_MISMATCH` |
| `idempotency-and-stress.test.ts` | Simultaneous duplicate requests | Two concurrent `Promise.all` requests with the same `Idempotency-Key` execute once |
| `idempotency-and-stress.test.ts` | **100 parallel transfers across 10 accounts** | 100 concurrent random transfers preserve exact total system money, zero negative balances, and clean reconciliation |
| `auth-limits-reconcile.test.ts` | `401`, `403`, and ownership enforcement | Blocks unauthenticated callers (`401`), non-admin `/admin/reconcile` (`403`), and cross-customer account access/transfers (`403`) |
| `auth-limits-reconcile.test.ts` | Daily transfer limit | Rejects transfers above `DAILY_TRANSFER_LIMIT_MINOR` with `422` and persists a `FAILED` transaction with `failure_reason` |
| `auth-limits-reconcile.test.ts` | Database immutability trigger | Direct `UPDATE` and `DELETE` on `ledger_entries` are rejected by PostgreSQL |
| `auth-limits-reconcile.test.ts` | Paginated transaction history | `GET /accounts/:id/transactions?page=1&limit=2` returns ordered pages and metadata |
| `auth-limits-reconcile.test.ts` | Admin reconciliation & drift detection | Passes normally (`balanced: true`); deliberately corrupting `accounts.balance` via SQL flags the exact `drift` |

---

## Key Design Decisions

1. **Double-Entry Accounting**: Every deposit debits the system `SYS-CASH-INR` account (`is_system = true`, allowed negative balance) and credits the customer account. Every transfer debits the sender and credits the receiver. Across the entire ledger, `SUM(DEBIT) == SUM(CREDIT)` always holds.
2. **Pessimistic Row Locking + Lock Ordering**: Using `SELECT ... FOR UPDATE` ordered by `id ASC` guarantees serialized balance checks and prevents circular-wait deadlocks on opposing transfers.
3. **Database-Serialized Idempotency**: Inserting into `idempotency_keys` (`ON CONFLICT DO NOTHING`) and locking the key row `FOR UPDATE` ensures that even two simultaneous identical HTTP requests cannot double-spend.
4. **Daily Limit Audit Persistence**: When a transfer violates `DAILY_TRANSFER_LIMIT_MINOR`, the rejected attempt is recorded as `status = 'FAILED'` outside the rolled-back transfer transaction so compliance/audit records are never lost.
5. **Reconciliation**: Independently recomputes every account's balance from immutable `ledger_entries` (`CREDIT - DEBIT`) and compares it to `accounts.balance`.

---

## Deployment

This service uses a persistent Node.js server + managed PostgreSQL (recommended over serverless functions due to `pg.Pool` and multi-statement `FOR UPDATE` transactions).

### Option A: Railway (Recommended DX)
1. Create a new Railway project from this GitHub repo and add a **PostgreSQL** service.
2. Set environment variables (`NODE_ENV=production`, `JWT_SECRET`, `JWT_EXPIRES_IN=15m`, `DAILY_TRANSFER_LIMIT_MINOR=10000000`, `DATABASE_URL` linked from Postgres).
3. Configure **Build**: `npm ci && npm run build`, **Pre-deploy**: `npm run migrate:up`, **Start**: `npm start`, **Healthcheck**: `/health`.

### Option B: Render (Blueprint Included)
1. Connect your GitHub repo on Render and import [`render.yaml`](./render.yaml) (or create a Web Service manually).
2. Provision a Managed PostgreSQL database (Render Postgres or external Neon/Supabase free-tier Postgres) and set `DATABASE_URL` in Render's environment variables.
3. Render runs `npm ci && npm run build`, executes `npm run migrate:up && npm start` on boot, and monitors `/health`.

---

## v2 Roadmap

* Transactional Outbox table + background worker for webhook/event publishing
* Compensating reversal transactions (`POST /transfers/:id/reverse`)
* Configurable velocity & fraud scoring rules
* `k6` / Artillery load-testing suite against staging
