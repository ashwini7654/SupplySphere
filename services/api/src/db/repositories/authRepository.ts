import type { Pool, PoolClient } from "pg";
import { getPool } from "../pool";

export type RoleName =
  | "procurement_officer"
  | "supplier"
  | "warehouse_operator"
  | "production_planner"
  | "quality_inspector"
  | "finance_officer";

export type ScopeType = "plant" | "warehouse" | "supplier";

export interface UserScope {
  scopeType: ScopeType;
  scopeId: string;
}

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  fullName: string;
  roleId: string;
  roleName: RoleName;
  isActive: boolean;
  createdAt: Date;
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedByTokenId: string | null;
}

export interface AuditLogInput {
  actorId: string | null;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  requestId?: string | null;
  ipAddress?: string | null;
}

type Queryable = Pool | PoolClient;

export class AuthRepository {
  private readonly db: Queryable;

  constructor(db: Queryable = getPool()) {
    this.db = db;
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const { rows } = await this.db.query<{
      id: string;
      email: string;
      password_hash: string;
      full_name: string;
      role_id: string;
      role_name: RoleName;
      is_active: boolean;
      created_at: Date;
    }>(
      `SELECT u.id, u.email, u.password_hash, u.full_name, u.role_id, r.name AS role_name, u.is_active, u.created_at
       FROM auth.users u
       JOIN auth.roles r ON r.id = u.role_id
       WHERE LOWER(u.email) = LOWER($1)`,
      [email],
    );

    if (rows.length === 0) {
      return null;
    }

    const row = rows[0];
    return {
      id: row.id,
      email: row.email,
      passwordHash: row.password_hash,
      fullName: row.full_name,
      roleId: row.role_id,
      roleName: row.role_name,
      isActive: row.is_active,
      createdAt: row.created_at,
    };
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    const { rows } = await this.db.query<{
      id: string;
      email: string;
      password_hash: string;
      full_name: string;
      role_id: string;
      role_name: RoleName;
      is_active: boolean;
      created_at: Date;
    }>(
      `SELECT u.id, u.email, u.password_hash, u.full_name, u.role_id, r.name AS role_name, u.is_active, u.created_at
       FROM auth.users u
       JOIN auth.roles r ON r.id = u.role_id
       WHERE u.id = $1`,
      [userId],
    );

    if (rows.length === 0) {
      return null;
    }

    const row = rows[0];
    return {
      id: row.id,
      email: row.email,
      passwordHash: row.password_hash,
      fullName: row.full_name,
      roleId: row.role_id,
      roleName: row.role_name,
      isActive: row.is_active,
      createdAt: row.created_at,
    };
  }

  async findRoleByName(name: string): Promise<{ id: string; name: string } | null> {
    const { rows } = await this.db.query<{ id: string; name: string }>(
      "SELECT id, name FROM auth.roles WHERE name = $1",
      [name],
    );
    return rows[0] ?? null;
  }

  async createUser(input: {
    email: string;
    passwordHash: string;
    fullName: string;
    roleId: string;
  }): Promise<{ id: string; email: string; fullName: string; roleId: string }> {
    const { rows } = await this.db.query<{
      id: string;
      email: string;
      full_name: string;
      role_id: string;
    }>(
      `INSERT INTO auth.users (email, password_hash, full_name, role_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, full_name, role_id`,
      [input.email.toLowerCase(), input.passwordHash, input.fullName, input.roleId],
    );
    const row = rows[0];
    return {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      roleId: row.role_id,
    };
  }

  async getUserPermissions(userId: string): Promise<string[]> {
    const { rows } = await this.db.query<{ code: string }>(
      `SELECT p.code
       FROM auth.users u
       JOIN auth.role_permissions rp ON rp.role_id = u.role_id
       JOIN auth.permissions p ON p.id = rp.permission_id
       WHERE u.id = $1
       ORDER BY p.code`,
      [userId],
    );
    return rows.map((r) => r.code);
  }

  async getUserScopes(userId: string): Promise<UserScope[]> {
    const { rows } = await this.db.query<{ scope_type: ScopeType; scope_id: string }>(
      `SELECT scope_type, scope_id
       FROM auth.user_scopes
       WHERE user_id = $1`,
      [userId],
    );
    return rows.map((r) => ({
      scopeType: r.scope_type,
      scopeId: r.scope_id,
    }));
  }

  async getApprovalLimit(userId: string, roleId: string, resourceType = "purchase_order"): Promise<number | null> {
    const { rows } = await this.db.query<{ max_amount: string }>(
      `SELECT max_amount
       FROM auth.approval_limits
       WHERE resource_type = $3
         AND (user_id = $1 OR (user_id IS NULL AND role_id = $2))
       ORDER BY CASE WHEN user_id IS NOT NULL THEN 0 ELSE 1 END
       LIMIT 1`,
      [userId, roleId, resourceType],
    );
    return rows.length > 0 ? Number.parseFloat(rows[0].max_amount) : null;
  }

  async storeRefreshToken(input: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
  }): Promise<RefreshTokenRecord> {
    const { rows } = await this.db.query<{
      id: string;
      user_id: string;
      token_hash: string;
      family_id: string;
      expires_at: Date;
      revoked_at: Date | null;
      replaced_by_token_id: string | null;
    }>(
      `INSERT INTO auth.refresh_tokens (user_id, token_hash, family_id, expires_at)
       VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, token_hash, family_id, expires_at, revoked_at, replaced_by_token_id`,
      [input.userId, input.tokenHash, input.familyId, input.expiresAt],
    );
    const row = rows[0];
    return {
      id: row.id,
      userId: row.user_id,
      tokenHash: row.token_hash,
      familyId: row.family_id,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      replacedByTokenId: row.replaced_by_token_id,
    };
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const { rows } = await this.db.query<{
      id: string;
      user_id: string;
      token_hash: string;
      family_id: string;
      expires_at: Date;
      revoked_at: Date | null;
      replaced_by_token_id: string | null;
    }>(
      `SELECT id, user_id, token_hash, family_id, expires_at, revoked_at, replaced_by_token_id
       FROM auth.refresh_tokens
       WHERE token_hash = $1`,
      [tokenHash],
    );
    if (rows.length === 0) {
      return null;
    }
    const row = rows[0];
    return {
      id: row.id,
      userId: row.user_id,
      tokenHash: row.token_hash,
      familyId: row.family_id,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      replacedByTokenId: row.replaced_by_token_id,
    };
  }

  async revokeRefreshToken(tokenId: string, replacedByTokenId?: string): Promise<void> {
    await this.db.query(
      `UPDATE auth.refresh_tokens
       SET revoked_at = NOW(), replaced_by_token_id = COALESCE($2, replaced_by_token_id)
       WHERE id = $1 AND revoked_at IS NULL`,
      [tokenId, replacedByTokenId ?? null],
    );
  }

  async revokeTokenFamily(familyId: string): Promise<void> {
    await this.db.query(
      `UPDATE auth.refresh_tokens
       SET revoked_at = NOW()
       WHERE family_id = $1 AND revoked_at IS NULL`,
      [familyId],
    );
  }

  async insertAuditLog(input: AuditLogInput): Promise<void> {
    await this.db.query(
      `INSERT INTO auth.audit_logs
         (actor_id, actor_role, action, resource_type, resource_id, before_state, after_state, request_id, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
      [
        input.actorId,
        input.actorRole,
        input.action,
        input.resourceType,
        input.resourceId ?? null,
        input.beforeState !== undefined ? JSON.stringify(input.beforeState) : null,
        input.afterState !== undefined ? JSON.stringify(input.afterState) : null,
        input.requestId ?? null,
        input.ipAddress ?? null,
      ],
    );
  }
}
