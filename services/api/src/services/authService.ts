import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { loadConfig } from "../config/env";
import {
  AuthRepository,
  type RoleName,
  type UserRecord,
  type UserScope,
} from "../db/repositories/authRepository";
import { AppError } from "../middleware/errorHandler";

export interface AccessTokenClaims {
  sub: string;
  email: string;
  fullName: string;
  role: RoleName;
  permissions: string[];
  scopes: UserScope[];
}

export interface AuthResult {
  user: {
    id: string;
    email: string;
    fullName: string;
    role: RoleName;
    permissions: string[];
    scopes: UserScope[];
  };
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export class AuthService {
  private readonly authRepo: AuthRepository;

  constructor(authRepo: AuthRepository = new AuthRepository()) {
    this.authRepo = authRepo;
  }

  async register(input: {
    email: string;
    password: string;
    fullName: string;
    role?: RoleName;
  }): Promise<AuthResult> {
    const existing = await this.authRepo.findUserByEmail(input.email);
    if (existing) {
      throw new AppError("Email is already registered", 409, "EMAIL_CONFLICT");
    }

    const targetRole = input.role ?? "supplier";
    const role = await this.authRepo.findRoleByName(targetRole);
    if (!role) {
      throw new AppError(`Invalid role: ${targetRole}`, 400, "INVALID_ROLE");
    }

    const passwordHash = await bcrypt.hash(input.password, 10);
    const created = await this.authRepo.createUser({
      email: input.email,
      passwordHash,
      fullName: input.fullName,
      roleId: role.id,
    });

    const user = await this.authRepo.findUserById(created.id);
    if (!user) {
      throw new AppError("Failed to load created user", 500, "INTERNAL_ERROR");
    }

    return this.issueTokenPair(user);
  }

  async login(email: string, password: string): Promise<AuthResult> {
    const user = await this.authRepo.findUserByEmail(email);
    if (!user || !user.isActive) {
      throw new AppError("Invalid email or password", 401, "INVALID_CREDENTIALS");
    }

    const matches = await bcrypt.compare(password, user.passwordHash);
    if (!matches) {
      throw new AppError("Invalid email or password", 401, "INVALID_CREDENTIALS");
    }

    return this.issueTokenPair(user);
  }

  async refresh(rawRefreshToken: string): Promise<AuthResult> {
    const tokenHash = hashToken(rawRefreshToken);
    const existing = await this.authRepo.findRefreshTokenByHash(tokenHash);

    if (!existing) {
      throw new AppError("Invalid refresh token", 401, "INVALID_REFRESH_TOKEN");
    }

    if (existing.revokedAt !== null) {
      await this.authRepo.revokeTokenFamily(existing.familyId);
      throw new AppError("Refresh token has been revoked", 401, "REFRESH_TOKEN_REVOKED");
    }

    if (existing.expiresAt.getTime() <= Date.now()) {
      await this.authRepo.revokeRefreshToken(existing.id);
      throw new AppError("Refresh token has expired", 401, "REFRESH_TOKEN_EXPIRED");
    }

    const user = await this.authRepo.findUserById(existing.userId);
    if (!user || !user.isActive) {
      await this.authRepo.revokeTokenFamily(existing.familyId);
      throw new AppError("User account is inactive", 401, "ACCOUNT_INACTIVE");
    }

    const nextResult = await this.issueTokenPair(user, existing.familyId);
    const nextHash = hashToken(nextResult.refreshToken);
    const nextRecord = await this.authRepo.findRefreshTokenByHash(nextHash);
    await this.authRepo.revokeRefreshToken(existing.id, nextRecord?.id);

    return nextResult;
  }

  async logout(rawRefreshToken: string): Promise<void> {
    const tokenHash = hashToken(rawRefreshToken);
    const existing = await this.authRepo.findRefreshTokenByHash(tokenHash);
    if (existing && existing.revokedAt === null) {
      await this.authRepo.revokeRefreshToken(existing.id);
    }
  }

  async getCurrentUserProfile(userId: string) {
    const user = await this.authRepo.findUserById(userId);
    if (!user || !user.isActive) {
      throw new AppError("User not found", 404, "USER_NOT_FOUND");
    }
    const [permissions, scopes] = await Promise.all([
      this.authRepo.getUserPermissions(user.id),
      this.authRepo.getUserScopes(user.id),
    ]);

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.roleName,
      permissions,
      scopes,
    };
  }

  private async issueTokenPair(user: UserRecord, existingFamilyId?: string): Promise<AuthResult> {
    const config = loadConfig();
    const [permissions, scopes] = await Promise.all([
      this.authRepo.getUserPermissions(user.id),
      this.authRepo.getUserScopes(user.id),
    ]);

    const claims: AccessTokenClaims = {
      sub: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.roleName,
      permissions,
      scopes,
    };

    const accessToken = jwt.sign(claims, config.jwtSecret, {
      expiresIn: config.accessTokenTtlSeconds,
    });

    const rawRefreshToken = crypto.randomBytes(48).toString("hex");
    const familyId = existingFamilyId ?? crypto.randomUUID();
    const expiresAt = new Date(Date.now() + config.refreshTokenTtlSeconds * 1000);

    await this.authRepo.storeRefreshToken({
      userId: user.id,
      tokenHash: hashToken(rawRefreshToken),
      familyId,
      expiresAt,
    });

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.roleName,
        permissions,
        scopes,
      },
      accessToken,
      refreshToken: rawRefreshToken,
      expiresInSeconds: config.accessTokenTtlSeconds,
    };
  }
}
