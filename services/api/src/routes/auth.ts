import { Router } from "express";
import { AuthRepository, type RoleName } from "../db/repositories/authRepository";
import { recordAuditLog } from "../lib/audit";
import { authenticate } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { AuthService } from "../services/authService";

export function createAuthRouter(
  authService: AuthService = new AuthService(),
  authRepo: AuthRepository = new AuthRepository(),
): Router {
  const router = Router();

  router.post("/register", async (req, res, next) => {
    try {
      const { email, password, fullName, role } = req.body as {
        email?: string;
        password?: string;
        fullName?: string;
        role?: RoleName;
      };

      if (!email || !password || !fullName) {
        throw new AppError("email, password, and fullName are required", 400, "VALIDATION_ERROR");
      }
      if (password.length < 8) {
        throw new AppError("Password must be at least 8 characters", 400, "VALIDATION_ERROR");
      }

      const result = await authService.register({ email, password, fullName, role });
      await recordAuditLog(authRepo, req, {
        action: "auth.register",
        resourceType: "user",
        resourceId: result.user.id,
        afterState: { email: result.user.email, role: result.user.role },
      });

      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/login", async (req, res, next) => {
    try {
      const { email, password } = req.body as { email?: string; password?: string };
      if (!email || !password) {
        throw new AppError("email and password are required", 400, "VALIDATION_ERROR");
      }

      const result = await authService.login(email, password);
      await authRepo.insertAuditLog({
        actorId: result.user.id,
        actorRole: result.user.role,
        action: "auth.login",
        resourceType: "user",
        resourceId: result.user.id,
        requestId: req.id,
        ipAddress: req.ip ?? null,
      });

      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/refresh", async (req, res, next) => {
    try {
      const { refreshToken } = req.body as { refreshToken?: string };
      if (!refreshToken) {
        throw new AppError("refreshToken is required", 400, "VALIDATION_ERROR");
      }

      const result = await authService.refresh(refreshToken);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post("/logout", async (req, res, next) => {
    try {
      const { refreshToken } = req.body as { refreshToken?: string };
      if (!refreshToken) {
        throw new AppError("refreshToken is required", 400, "VALIDATION_ERROR");
      }

      await authService.logout(refreshToken);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.get("/me", authenticate, async (req, res, next) => {
    try {
      const profile = await authService.getCurrentUserProfile(req.user!.id);
      res.status(200).json({ user: profile });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
