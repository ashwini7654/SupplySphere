import type { NextFunction, Request, Response } from "express";
import { type ZodSchema } from "zod";
import { AppError } from "./errorHandler";

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(
        new AppError(
          "Request body validation failed",
          400,
          "VALIDATION_ERROR",
          parsed.error.flatten().fieldErrors,
        ),
      );
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function validateQuery<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      next(
        new AppError(
          "Query parameter validation failed",
          400,
          "VALIDATION_ERROR",
          parsed.error.flatten().fieldErrors,
        ),
      );
      return;
    }
    (req as Request & { validatedQuery?: T }).validatedQuery = parsed.data;
    next();
  };
}

export function validateParams<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.params);
    if (!parsed.success) {
      next(
        new AppError(
          "Path parameter validation failed",
          400,
          "VALIDATION_ERROR",
          parsed.error.flatten().fieldErrors,
        ),
      );
      return;
    }
    next();
  };
}
