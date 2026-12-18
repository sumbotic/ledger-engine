import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth";
import { executeTransfer } from "../services/transfer.service";
import { ValidationError } from "../utils/errors";

const router = Router();

router.use(authenticate);

const transferSchema = z.object({
  fromAccountId: z.number().int().positive(),
  toAccountId: z.number().int().positive(),
  amount: z.number().int().positive().max(100_000_000_000),
  description: z.string().trim().max(500).optional(),
});

router.post("/", async (req, res) => {
  const idempotencyKey = req.header("idempotency-key")?.trim();
  if (!idempotencyKey) {
    throw new ValidationError("Idempotency-Key header is required");
  }

  const body = transferSchema.parse(req.body);
  const result = await executeTransfer({
    fromAccountId: body.fromAccountId,
    toAccountId: body.toAccountId,
    amount: body.amount,
    description: body.description,
    idempotencyKey,
    actor: req.user!,
  });

  if (result.replayed) {
    res.setHeader("X-Idempotent-Replay", "true");
  }

  res.status(result.statusCode).json(result.body);
});

export default router;
