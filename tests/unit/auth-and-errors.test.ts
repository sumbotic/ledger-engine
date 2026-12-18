import { NextFunction, Request, Response } from "express";
import { z } from "zod";
import {
  authenticate,
  requireRole,
  signAuthToken,
} from "../../src/middleware/auth";
import { errorHandler } from "../../src/middleware/errorHandler";
import {
  ForbiddenError,
  UnauthorizedError,
  UnprocessableEntityError,
} from "../../src/utils/errors";

function createMockRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status: jest.fn().mockImplementation(function (
      this: { statusCode: number },
      code: number
    ) {
      this.statusCode = code;
      return this;
    }),
    json: jest.fn().mockImplementation(function (
      this: { body: unknown },
      payload: unknown
    ) {
      this.body = payload;
      return this;
    }),
  };
  return res;
}

describe("Auth Middleware & Error Handler Unit Tests", () => {
  test("authenticate rejects missing or invalid bearer tokens with 401", () => {
    const next = jest.fn() as NextFunction;
    const res = createMockRes() as unknown as Response;

    const reqMissing = { header: () => undefined } as unknown as Request;
    expect(() => authenticate(reqMissing, res, next)).toThrow(UnauthorizedError);

    const reqBadToken = {
      header: () => "Bearer invalid.jwt.token",
    } as unknown as Request;
    expect(() => authenticate(reqBadToken, res, next)).toThrow(
      UnauthorizedError
    );
  });

  test("authenticate attaches req.user for valid JWT and requireRole checks role", () => {
    const token = signAuthToken({
      id: 42,
      email: "user@example.com",
      role: "CUSTOMER",
    });

    const req = {
      header: (name: string) =>
        name.toLowerCase() === "authorization" ? `Bearer ${token}` : undefined,
    } as unknown as Request;
    const res = createMockRes() as unknown as Response;
    const next = jest.fn() as NextFunction;

    authenticate(req, res, next);
    expect(req.user).toEqual({
      id: 42,
      email: "user@example.com",
      role: "CUSTOMER",
    });
    expect(next).toHaveBeenCalledTimes(1);

    const adminOnly = requireRole("ADMIN");
    expect(() => adminOnly(req, res, next)).toThrow(ForbiddenError);

    const customerAllowed = requireRole("CUSTOMER", "ADMIN");
    customerAllowed(req, res, next);
    expect(next).toHaveBeenCalledTimes(2);
  });

  test("errorHandler returns consistent JSON shape for AppError and ZodError", () => {
    const req = {} as Request;
    const next = jest.fn() as NextFunction;

    const resApp = createMockRes();
    errorHandler(
      new UnprocessableEntityError("INSUFFICIENT_FUNDS", "Low balance"),
      req,
      resApp as unknown as Response,
      next
    );
    expect(resApp.statusCode).toBe(422);
    expect(resApp.body).toEqual({
      error: {
        code: "INSUFFICIENT_FUNDS",
        message: "Low balance",
        requestId: null,
      },
    });

    const parsed = z.object({ amount: z.number().int().positive() }).safeParse({
      amount: -10,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const resZod = createMockRes();
      errorHandler(parsed.error, req, resZod as unknown as Response, next);
      expect(resZod.statusCode).toBe(400);
      expect((resZod.body as { error: { code: string } }).error.code).toBe(
        "VALIDATION_ERROR"
      );
    }
  });
});
