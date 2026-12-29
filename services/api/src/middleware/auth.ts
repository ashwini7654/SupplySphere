import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { loadConfig } from "../config/env";
import type { AuthRepository, RoleName, UserScope } from "../db/repositories/authRepository";
import type { AccessTokenClaims } from "../services/authService";
import { AppError } from "./errorHandler";

export interface RequestUser {
  id: string;
  email: string;
  fullName: string;
  role: RoleName;
  permissions: string[];
  scopes: UserScope[];
}

declare global {
  namespace Express {
    interface Request {
      user?: RequestUser;
    }
  }
}

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.header("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    next(new AppError("Missing or invalid Authorization header", 401, "UNAUTHORIZED"));
    return;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  const config = loadConfig();

  try {
    const decoded = jwt.verify(token, config.jwtSecret) as AccessTokenClaims;
    req.user = {
      id: decoded.sub,
      email: decoded.email,
      fullName: decoded.fullName,
      role: decoded.role,
      permissions: decoded.permissions ?? [],
      scopes: decoded.scopes ?? [],
    };
    next();
  } catch (err) {
    const isExpired = err instanceof jwt.TokenExpiredError;
    next(
      new AppError(
        isExpired ? "Access token has expired" : "Invalid access token",
        401,
        isExpired ? "TOKEN_EXPIRED" : "INVALID_TOKEN",
      ),
    );
  }
}

export function requireRole(...allowedRoles: RoleName[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError("Authentication required", 401, "UNAUTHORIZED"));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(new AppError("Insufficient role privileges", 403, "FORBIDDEN"));
      return;
    }
    next();
  };
}

export function requirePermission(...requiredPermissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError("Authentication required", 401, "UNAUTHORIZED"));
      return;
    }
    const missing = requiredPermissions.filter((perm) => !req.user!.permissions.includes(perm));
    if (missing.length > 0) {
      next(new AppError(`Missing permissions: ${missing.join(", ")}`, 403, "FORBIDDEN"));
      return;
    }
    next();
  };
}

export function assertSupplierScope(user: RequestUser, supplierId: string): void {
  if (user.role !== "supplier") {
    return;
  }
  const hasScope = user.scopes.some(
    (s) => s.scopeType === "supplier" && s.scopeId === supplierId,
  );
  if (!hasScope) {
    throw new AppError("Supplier is not authorized for this resource", 403, "SCOPE_FORBIDDEN");
  }
}

export function assertWarehouseScope(user: RequestUser, warehouseId: string): void {
  if (user.role !== "warehouse_operator") {
    return;
  }
  const hasScope = user.scopes.some(
    (s) => s.scopeType === "warehouse" && s.scopeId === warehouseId,
  );
  if (!hasScope) {
    throw new AppError("Operator is not authorized for this warehouse", 403, "SCOPE_FORBIDDEN");
  }
}

export async function assertApprovalLimit(
  authRepo: AuthRepository,
  user: RequestUser,
  amount: number,
  resourceType = "purchase_order",
): Promise<void> {
  const dbUser = await authRepo.findUserById(user.id);
  if (!dbUser) {
    throw new AppError("Approver account not found", 401, "UNAUTHORIZED");
  }
  const maxAmount = await authRepo.getApprovalLimit(dbUser.id, dbUser.roleId, resourceType);
  if (maxAmount !== null && amount > maxAmount) {
    throw new AppError(
      `Amount ${amount} exceeds approval limit of ${maxAmount}`,
      403,
      "APPROVAL_LIMIT_EXCEEDED",
    );
  }
}
