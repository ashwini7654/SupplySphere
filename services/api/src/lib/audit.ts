import type { Request } from "express";
import type { AuthRepository } from "../db/repositories/authRepository";

export interface AuditEntry {
  action: string;
  resourceType: string;
  resourceId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
}

export async function recordAuditLog(
  authRepo: AuthRepository,
  req: Request,
  entry: AuditEntry,
): Promise<void> {
  await authRepo.insertAuditLog({
    actorId: req.user?.id ?? null,
    actorRole: req.user?.role ?? "anonymous",
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId ?? null,
    beforeState: entry.beforeState,
    afterState: entry.afterState,
    requestId: req.id ?? null,
    ipAddress: req.ip ?? null,
  });
}
