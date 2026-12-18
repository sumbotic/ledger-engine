# Why Deterministic Lock Ordering Prevents Deadlocks

## The Problem
Consider two concurrent transfers executing inside PostgreSQL transactions:
- **Transaction 1**: Transfer from Account `A` (id = 1) to Account `B` (id = 2)
- **Transaction 2**: Transfer from Account `B` (id = 2) to Account `A` (id = 1)

If each transaction acquires row locks in `(fromAccountId, toAccountId)` order:
1. T1 locks Account `1` (`FOR UPDATE`).
2. T2 locks Account `2` (`FOR UPDATE`).
3. T1 tries to lock Account `2` and blocks waiting for T2.
4. T2 tries to lock Account `1` and blocks waiting for T1.

This creates a **circular wait**, forcing PostgreSQL's deadlock detector (`SQLSTATE 40P01`) to abort one of the transactions.

## The Solution
In `src/services/transfer.service.ts` and `src/services/account.service.ts`, all participating account IDs are sorted ascending before locking in a single query:

```sql
SELECT id, user_id, balance, currency, status, is_system
FROM accounts
WHERE id = ANY($1::bigint[])
ORDER BY id ASC
FOR UPDATE;
```

Now both T1 and T2 attempt to lock Account `1` first, then Account `2`. Whichever transaction acquires Account `1` first proceeds cleanly to Account `2` and commits, while the second transaction waits safely and then reads the committed post-transfer balances with **zero deadlocks** and **zero lost updates**.
