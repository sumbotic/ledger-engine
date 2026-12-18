import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth";
import {
  createAccount,
  depositToAccount,
  getAccountById,
  getAccountTransactions,
} from "../services/account.service";
import { ForbiddenError } from "../utils/errors";

const router = Router();

router.use(authenticate);

const accountIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const createAccountSchema = z.object({
  ownerName: z.string().trim().min(1).max(100),
  currency: z.string().trim().length(3).default("INR"),
  userId: z.number().int().positive().optional(),
});

const depositSchema = z.object({
  amount: z.number().int().positive().max(100_000_000_000),
  description: z.string().trim().max(500).optional(),
});

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

router.post("/", async (req, res) => {
  const body = createAccountSchema.parse(req.body);
  const actor = req.user!;

  if (body.userId !== undefined && body.userId !== actor.id && actor.role !== "ADMIN") {
    throw new ForbiddenError("Only ADMIN can create accounts for another user");
  }

  const account = await createAccount({
    userId: body.userId ?? actor.id,
    ownerName: body.ownerName,
    currency: body.currency,
  });

  res.status(201).json({ account });
});

router.get("/:id", async (req, res) => {
  const { id } = accountIdParamSchema.parse(req.params);
  const account = await getAccountById(id, req.user!);
  res.status(200).json({ account });
});

router.post("/:id/deposit", async (req, res) => {
  const { id } = accountIdParamSchema.parse(req.params);
  const body = depositSchema.parse(req.body);

  const result = await depositToAccount({
    accountId: id,
    amount: body.amount,
    description: body.description,
    actor: req.user!,
  });

  res.status(201).json(result);
});

router.get("/:id/transactions", async (req, res) => {
  const { id } = accountIdParamSchema.parse(req.params);
  const query = paginationQuerySchema.parse(req.query);

  const result = await getAccountTransactions({
    accountId: id,
    actor: req.user!,
    page: query.page,
    limit: query.limit,
  });

  res.status(200).json(result);
});

export default router;
