import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config/env";
import { runMigrations } from "../src/db/migrate";
import { closePool, getPool } from "../src/db/pool";
import { runSeed } from "../src/db/seed";

const config = loadConfig();
const app = createApp({
  config,
  isShuttingDown: () => false,
});

describe("SupplySphere Database, Auth & RBAC Integration", () => {
  let po1Id: string;
  let po2Id: string;

  beforeAll(async () => {
    const pool = getPool();
    await runMigrations(pool);
    await runSeed(pool);
    // Verify idempotency by running seed a second time
    await runSeed(pool);

    const poRes = await pool.query<{ id: string; po_number: string }>(
      "SELECT id, po_number FROM procurement.purchase_orders WHERE po_number IN ('PO-2026-0001', 'PO-2026-0002')",
    );
    po1Id = poRes.rows.find((r) => r.po_number === "PO-2026-0001")!.id;
    po2Id = poRes.rows.find((r) => r.po_number === "PO-2026-0002")!.id;
  });

  afterAll(async () => {
    await closePool();
  });

  it("enforces append-only inventory_ledger and immutable audit_logs triggers", async () => {
    const pool = getPool();

    await expect(
      pool.query("UPDATE warehouse.inventory_ledger SET delta_qty = 999"),
    ).rejects.toThrow(/append-only/i);

    await expect(
      pool.query("DELETE FROM warehouse.inventory_ledger"),
    ).rejects.toThrow(/append-only/i);

    await expect(
      pool.query("DELETE FROM auth.audit_logs"),
    ).rejects.toThrow(/immutable/i);
  });

  it("logs in, rotates refresh token, fetches /me, and revokes on logout", async () => {
    const loginRes = await request(app).post("/api/v1/auth/login").send({
      email: "procurement@supplysphere.io",
      password: process.env.SEED_DEFAULT_PASSWORD ?? "SupplySphere!2026",
    });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.accessToken).toBeTruthy();
    expect(loginRes.body.refreshToken).toBeTruthy();
    expect(loginRes.body.user.role).toBe("procurement_officer");

    const meRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${loginRes.body.accessToken}`);

    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe("procurement@supplysphere.io");
    expect(meRes.body.user.permissions).toContain("procurement:po:approve");

    const refreshRes = await request(app).post("/api/v1/auth/refresh").send({
      refreshToken: loginRes.body.refreshToken,
    });

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.refreshToken).not.toBe(loginRes.body.refreshToken);

    // Reusing the rotated refresh token must fail (family revocation)
    const reuseRes = await request(app).post("/api/v1/auth/refresh").send({
      refreshToken: loginRes.body.refreshToken,
    });
    expect(reuseRes.status).toBe(401);

    // Logout revokes the active refresh token
    const logoutRes = await request(app).post("/api/v1/auth/logout").send({
      refreshToken: refreshRes.body.refreshToken,
    });
    expect(logoutRes.status).toBe(204);

    const postLogoutRefresh = await request(app).post("/api/v1/auth/refresh").send({
      refreshToken: refreshRes.body.refreshToken,
    });
    expect(postLogoutRefresh.status).toBe(401);
  });

  it("rejects invalid credentials and expired/invalid JWTs", async () => {
    const badLogin = await request(app).post("/api/v1/auth/login").send({
      email: "procurement@supplysphere.io",
      password: "WrongPassword123!",
    });
    expect(badLogin.status).toBe(401);

    const expiredToken = jwt.sign(
      { sub: "00000000-0000-0000-0000-000000000000", role: "supplier" },
      config.jwtSecret,
      { expiresIn: -10 },
    );

    const expiredRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe("TOKEN_EXPIRED");

    const invalidRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", "Bearer not-a-valid-jwt");
    expect(invalidRes.status).toBe(401);
    expect(invalidRes.body.error.code).toBe("INVALID_TOKEN");
  });

  it("enforces RBAC (403) and supplier resource scoping", async () => {
    const supplierLogin = await request(app).post("/api/v1/auth/login").send({
      email: "supplier@apexmetals.io",
      password: process.env.SEED_DEFAULT_PASSWORD ?? "SupplySphere!2026",
    });
    expect(supplierLogin.status).toBe(200);
    const supplierToken = supplierLogin.body.accessToken;

    // Supplier can read their own PO (PO-2026-0001 -> SUP-APEX)
    const ownPoRes = await request(app)
      .get(`/api/v1/procurement/purchase-orders/${po1Id}`)
      .set("Authorization", `Bearer ${supplierToken}`);
    expect(ownPoRes.status).toBe(200);
    expect(ownPoRes.body.purchaseOrder.poNumber).toBe("PO-2026-0001");

    // Supplier is blocked from another supplier's PO (PO-2026-0002 -> SUP-TITAN)
    const otherPoRes = await request(app)
      .get(`/api/v1/procurement/purchase-orders/${po2Id}`)
      .set("Authorization", `Bearer ${supplierToken}`);
    expect(otherPoRes.status).toBe(403);
    expect(otherPoRes.body.error.code).toBe("SCOPE_FORBIDDEN");

    // Supplier is denied from approving POs (RBAC 403)
    const approveDenied = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po1Id}/approve`)
      .set("Authorization", `Bearer ${supplierToken}`);
    expect(approveDenied.status).toBe(403);
  });

  it("enforces approval_limits for procurement_officer vs finance_officer", async () => {
    // PO-2026-0002 is $32,000.00 (procurement_officer limit is $10,000; finance_officer limit is $50,000)
    const procLogin = await request(app).post("/api/v1/auth/login").send({
      email: "procurement@supplysphere.io",
      password: process.env.SEED_DEFAULT_PASSWORD ?? "SupplySphere!2026",
    });

    const procApprove = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po2Id}/approve`)
      .set("Authorization", `Bearer ${procLogin.body.accessToken}`);
    expect(procApprove.status).toBe(403);
    expect(procApprove.body.error.code).toBe("APPROVAL_LIMIT_EXCEEDED");

    const finLogin = await request(app).post("/api/v1/auth/login").send({
      email: "finance@supplysphere.io",
      password: process.env.SEED_DEFAULT_PASSWORD ?? "SupplySphere!2026",
    });

    const finApprove = await request(app)
      .post(`/api/v1/procurement/purchase-orders/${po2Id}/approve`)
      .set("Authorization", `Bearer ${finLogin.body.accessToken}`);
    expect(finApprove.status).toBe(200);
    expect(finApprove.body.status).toBe("approved");
  });
});
