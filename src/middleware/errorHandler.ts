import { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/errors";
import { getRequestId, logger } from "../utils/logger";

interface PgErrorLike {
  code?: string;
  detail?: string;
  constraint?: string;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  const requestId = getRequestId() || null;

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        requestId,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid request payload or parameters",
        requestId,
        details: err.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
    return;
  }

  const pgErr = err as PgErrorLike | undefined;
  if (pgErr?.code === "23505") {
    res.status(409).json({
      error: {
        code: "DUPLICATE_RESOURCE",
        message: "Resource already exists",
        requestId,
      },
    });
    return;
  }

  if (pgErr?.code === "23514") {
    res.status(422).json({
      error: {
        code: "CONSTRAINT_VIOLATION",
        message: "Operation violates ledger balance or value constraints",
        requestId,
      },
    });
    return;
  }

  logger.error("request.unhandled_error", {
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });

  res.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected error occurred",
      requestId,
    },
  });
}
