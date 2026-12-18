import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import { logger, requestContext } from "../utils/logger";

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const incoming = req.header("x-request-id");
  const requestId =
    incoming && incoming.trim().length > 0
      ? incoming.trim()
      : crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);

  const startedAt = Date.now();
  requestContext.run({ requestId }, () => {
    logger.info("request.started", {
      method: req.method,
      path: req.originalUrl,
    });

    res.on("finish", () => {
      logger.info("request.completed", {
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Date.now() - startedAt,
      });
    });

    next();
  });
}
