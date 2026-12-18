import cors from "cors";
import express from "express";
import helmet from "helmet";
import { pool } from "./db/pool";
import { errorHandler } from "./middleware/errorHandler";
import { requestIdMiddleware } from "./middleware/requestId";
import accountRoutes from "./routes/account.routes";
import adminRoutes from "./routes/admin.routes";
import authRoutes from "./routes/auth.routes";
import transferRoutes from "./routes/transfer.routes";
import { NotFoundError } from "./utils/errors";
import { getRequestId, logger } from "./utils/logger";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors());
  app.use(express.json());
  app.use(requestIdMiddleware);

  app.get("/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.status(200).json({
        status: "OK",
        db: "connected",
        requestId: getRequestId() || null,
      });
    } catch (err) {
      logger.error("healthcheck.failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      res.status(503).json({
        status: "ERROR",
        db: "disconnected",
        requestId: getRequestId() || null,
      });
    }
  });

  app.use("/auth", authRoutes);
  app.use("/accounts", accountRoutes);
  app.use("/transfers", transferRoutes);
  app.use("/admin", adminRoutes);

  app.use((req, _res, next) => {
    next(new NotFoundError(`Route ${req.method} ${req.originalUrl} not found`));
  });

  app.use(errorHandler);

  return app;
}

export const app = createApp();
