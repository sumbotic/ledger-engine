import { Router } from "express";
import { authenticate, requireRole } from "../middleware/auth";
import { runReconciliation } from "../services/reconciliation.service";

const router = Router();

router.use(authenticate, requireRole("ADMIN"));

router.get("/reconcile", async (_req, res) => {
  const report = await runReconciliation();
  res.status(200).json(report);
});

router.post("/reconcile", async (_req, res) => {
  const report = await runReconciliation();
  res.status(200).json(report);
});

export default router;
