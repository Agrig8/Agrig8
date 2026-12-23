import { Response, Router } from "express";
import { StrKey } from "@stellar/stellar-sdk";
import { authMiddleware } from "../middleware/auth.middleware";
import { adminMiddleware } from "../middleware/admin.middleware";
import { AuthRequest, AuthService } from "../services/auth.service";
import { adminSessionService } from "../services/adminSession.service";
import { deviceContextFromRequest } from "../lib/deviceContext";
import { createWalletRateLimiter } from "../lib/rateLimit";
import { RATE_LIMIT_CONFIG } from "../config/rateLimit";
import { runtimeEnvValue } from "../config/env";
import { prisma } from "../lib/db";
import { csrfToken } from "../middleware/csrf.middleware";
import { requireAdminScope } from "../middleware/adminActionScope.middleware";
import { adminFeatureGate } from "../middleware/adminFeatureGate.middleware";
import { requireAdminReason } from "../lib/adminReason";
import { adminAuditService } from "../services/adminAudit.service";
import { keyRotationService } from "../services/keyRotation.service";

function toIso(seconds: number | undefined): string | null {
  return typeof seconds === "number"
    ? new Date(seconds * 1000).toISOString()
    : null;
}

const adminRateLimit = createWalletRateLimiter(RATE_LIMIT_CONFIG.admin, "admin");

export function createAdminAuthRouter(): Router {
  const router = Router();

  router.get("/api/admin/csrf-token", authMiddleware, adminMiddleware, csrfToken);

  // Diagnostic endpoint so admins can verify exactly which JWT claims the
  // backend parsed from their bearer token, without decoding it by hand.
  router.get(
    "/api/admin/auth/claims",
    authMiddleware,
    adminMiddleware,
    adminRateLimit,
    (req: AuthRequest, res: Response) => {
      const user = req.user!;
      res.status(200).json({
        walletAddress: user.walletAddress,
        tokenId: user.jti,
        issuedAt: toIso(user.iat),
        expiresAt: toIso(user.exp),
        issuer: user.iss ?? null,
        audience: user.aud ?? null,
        tier: user.tier ?? null,
        deviceBound: user.tier === "admin" && typeof user.deviceHash === "string",
      });
    },
  );

  /**
   * Step-up: mint a short-TTL admin token bound to the current device context
   * and register it in the session registry (issue #198). The presenting token
   * must already pass admin auth; its JTI is revoked so the credential rotates.
   */
  router.post(
    "/api/admin/auth/step-up",
    authMiddleware,
    adminMiddleware,
    adminRateLimit,
    async (req: AuthRequest, res: Response): Promise<void> => {
      try {
        const user = req.user!;
        const ctx = deviceContextFromRequest(req);
        const userAgent =
          typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "";

        const { token, jti, expiresAt } = await AuthService.issueAdminToken(
          user.walletAddress,
          { ...ctx, userAgent },
        );

        // Rotate: retire the credential that was used to step up.
        if (user.jti && user.jti !== jti) {
          const prevExp = user.exp ?? Math.floor(Date.now() / 1000) + 60;
          await AuthService.revokeToken(user.jti, prevExp);
          await adminSessionService.revoke(user.jti);
        }

        res.status(200).json({
          token,
          jti,
          expiresAt: toIso(expiresAt),
          deviceBound: true,
          deviceHash: ctx.deviceHash,
          ipClass: ctx.ipClass,
        });
      } catch (error) {
        console.error("ADMIN STEP-UP ERROR:", error);
        res.status(500).json({ error: "Failed to issue device-bound admin session" });
      }
    },
  );

  /** List the caller's registered device-bound admin sessions (issue #198). */
  router.get(
    "/api/admin/sessions",
    authMiddleware,
    adminMiddleware,
    adminRateLimit,
    async (req: AuthRequest, res: Response): Promise<void> => {
      try {
        const sessions = await adminSessionService.listForWallet(req.user!.walletAddress);
        res.status(200).json({
          sessions: sessions.map((s) => ({
            jti: s.jti,
            deviceHash: s.deviceHash,
            ipClass: s.ipClass,
            userAgent: s.userAgent,
            issuedAt: toIso(s.issuedAt),
            expiresAt: toIso(s.expiresAt),
            lastSeenAt: toIso(s.lastSeenAt),
            current: s.jti === req.user!.jti,
          })),
        });
      } catch (error) {
        console.error("ADMIN SESSIONS LIST ERROR:", error);
        res.status(500).json({ error: "Failed to list admin sessions" });
      }
    },
  );

  /**
   * Revoke active admin sessions (Issue #49, extended for #198).
   * Body: `{ deviceHash }` revokes exactly the sessions for that device;
   * otherwise `{ jti }` (or the caller's own token JTI) is revoked.
   */
  router.post(
    "/api/admin/sessions/revoke",
    authMiddleware,
    adminMiddleware,
    adminRateLimit,
    async (req: AuthRequest, res: Response): Promise<void> => {
      try {
        const wallet = req.user!.walletAddress;

        if (typeof req.body?.deviceHash === "string" && req.body.deviceHash.length > 0) {
          const removed = await adminSessionService.revokeDevice(wallet, req.body.deviceHash);
          const now = Math.floor(Date.now() / 1000);
          await Promise.all(
            removed.map((s) => AuthService.revokeToken(s.jti, Math.max(s.expiresAt, now + 60))),
          );
          res.status(200).json({
            message: "Device session(s) revoked",
            deviceHash: req.body.deviceHash,
            revoked: removed.length,
            revokedAt: new Date().toISOString(),
          });
          return;
        }

        const jtiToRevoke = req.body?.jti || req.user?.jti;
        if (!jtiToRevoke || typeof jtiToRevoke !== "string") {
          res.status(400).json({ error: "Bad Request: missing jti or deviceHash to revoke" });
          return;
        }

        const expiresAt = req.user?.exp || Math.floor(Date.now() / 1000) + 86400;
        await AuthService.revokeToken(jtiToRevoke, expiresAt);
        // Best-effort registry cleanup (only relevant when binding is on); the
        // denylist above is what actually stops the token.
        if (runtimeEnvValue("ADMIN_SESSION_BINDING_ENABLED")) {
          void adminSessionService.revoke(jtiToRevoke).catch(() => undefined);
        }

        res.status(200).json({
          message: "Session revoked successfully",
          jti: jtiToRevoke,
          revokedAt: new Date().toISOString(),
        });
      } catch (error) {
        console.error("REVOKE HANDLER ERROR:", error);
        res.status(500).json({ error: "Failed to revoke admin session" });
      }
    },
  );

  /**
   * Bulk-revoke every outstanding JWT for a wallet by bumping its token
   * generation (Issue #213). Unlike /api/admin/sessions/revoke (single jti),
   * this invalidates all sessions immediately regardless of individual
   * expiry — for use on role/status/lock changes or incident response.
   */
  router.post(
    "/api/admin/sessions/revoke-all",
    authMiddleware,
    adminMiddleware,
    adminRateLimit,
    async (req: AuthRequest, res: Response): Promise<void> => {
      try {
        const walletAddress = req.body?.walletAddress;
        if (typeof walletAddress !== "string" || !StrKey.isValidEd25519PublicKey(walletAddress)) {
          res.status(400).json({ error: "Bad Request: walletAddress must be a valid Stellar public key" });
          return;
        }

        const tokenVersion = await AuthService.bumpTokenVersion(walletAddress);
        await prisma.adminActionAudit.create({
          data: {
            action: "REVOKE_ALL_SESSIONS",
            actorAddress: req.user!.walletAddress,
            targetReference: walletAddress.toLowerCase(),
            note: req.body?.reason && typeof req.body.reason === "string" ? req.body.reason : null,
          },
        });

        res.status(200).json({
          message: "All sessions revoked successfully",
          walletAddress: walletAddress.toLowerCase(),
          tokenVersion,
          revokedAt: new Date().toISOString(),
        });
      } catch (error) {
        console.error("REVOKE ALL HANDLER ERROR:", error);
        res.status(500).json({ error: "Failed to revoke sessions" });
      }
    },
  );

  /**
   * Issue #304: start (or resume) a PII encryption key rotation. The new key
   * version is created in the secret store and stored ciphertexts are
   * re-encrypted in bounded batches; the old version is only retired once no
   * ciphertext references it.
   */
  router.post(
    "/api/admin/privacy/pii-keys/rotate",
    authMiddleware,
    adminMiddleware,
    requireAdminScope("write"),
    adminFeatureGate("piiKeyRotation"),
    adminRateLimit,
    requireAdminReason,
    async (req: AuthRequest, res: Response): Promise<void> => {
      try {
        const reason = String(req.body.reason).trim();
        const batchSize =
          typeof req.body?.batchSize === "number" && Number.isFinite(req.body.batchSize)
            ? Math.max(1, Math.min(1000, Math.floor(req.body.batchSize)))
            : undefined;

        const result = await keyRotationService.startRotation({
          actor: req.user!.walletAddress,
          reason,
          batchSize,
        });

        await adminAuditService.record({
          action: "PII_KEY_ROTATION_START",
          actorAddress: req.user!.walletAddress,
          targetReference: result.rotationId,
          scope: "write",
          reason,
          metadata: {
            fromVersion: result.fromVersion,
            toVersion: result.toVersion,
            status: result.status,
          },
        });

        res.status(202).json(result);
      } catch (error) {
        console.error("PII KEY ROTATION START ERROR:", error);
        res.status(500).json({ error: "Failed to start PII key rotation" });
      }
    },
  );

  /** Issue #304: advance an in-flight rotation by one bounded batch. */
  router.post(
    "/api/admin/privacy/pii-keys/rotate/:rotationId/step",
    authMiddleware,
    adminMiddleware,
    requireAdminScope("write"),
    adminFeatureGate("piiKeyRotation"),
    adminRateLimit,
    requireAdminReason,
    async (req: AuthRequest, res: Response): Promise<void> => {
      try {
        const reason = String(req.body.reason).trim();
        const rotationId = req.params.rotationId;
        if (!rotationId) {
          res.status(400).json({ error: "Bad Request: missing rotationId" });
          return;
        }

        const result = await keyRotationService.stepRotation({
          rotationId,
          actor: req.user!.walletAddress,
          reason,
        });

        await adminAuditService.record({
          action: "PII_KEY_ROTATION_STEP",
          actorAddress: req.user!.walletAddress,
          targetReference: rotationId,
          scope: "write",
          reason,
          metadata: {
            processed: result.processed,
            remaining: result.remaining,
            status: result.status,
          },
        });

        res.status(200).json(result);
      } catch (error) {
        console.error("PII KEY ROTATION STEP ERROR:", error);
        res.status(500).json({ error: "Failed to advance PII key rotation" });
      }
    },
  );

  /** Issue #304: inspect rotation progress. */
  router.get(
    "/api/admin/privacy/pii-keys/rotate/:rotationId",
    authMiddleware,
    adminMiddleware,
    requireAdminScope("read"),
    adminFeatureGate("piiKeyRotation"),
    adminRateLimit,
    async (req: AuthRequest, res: Response): Promise<void> => {
      try {
        const rotationId = req.params.rotationId;
        if (!rotationId) {
          res.status(400).json({ error: "Bad Request: missing rotationId" });
          return;
        }
        const status = await keyRotationService.getRotationStatus(rotationId);
        if (!status) {
          res.status(404).json({ error: "Rotation not found" });
          return;
        }
        res.status(200).json(status);
      } catch (error) {
        console.error("PII KEY ROTATION STATUS ERROR:", error);
        res.status(500).json({ error: "Failed to read PII key rotation status" });
      }
    },
  );

  /**
   * Issue #304: retire the previous key version. Refuses while any stored
   * ciphertext still references it.
   */
  router.post(
    "/api/admin/privacy/pii-keys/rotate/:rotationId/retire",
    authMiddleware,
    adminMiddleware,
    requireAdminScope("write"),
    adminFeatureGate("piiKeyRotation"),
    adminRateLimit,
    requireAdminReason,
    async (req: AuthRequest, res: Response): Promise<void> => {
      try {
        const reason = String(req.body.reason).trim();
        const rotationId = req.params.rotationId;
        if (!rotationId) {
          res.status(400).json({ error: "Bad Request: missing rotationId" });
          return;
        }

        const result = await keyRotationService.retireOldVersion({
          rotationId,
          actor: req.user!.walletAddress,
          reason,
        });

        await adminAuditService.record({
          action: "PII_KEY_ROTATION_RETIRE",
          actorAddress: req.user!.walletAddress,
          targetReference: rotationId,
          scope: "write",
          reason,
          metadata: {
            retiredVersion: result.retiredVersion,
            status: result.status,
          },
        });

        res.status(200).json(result);
      } catch (error) {
        if (error instanceof keyRotationService.RetirementBlockedError) {
          res.status(409).json({
            error: "Old key version is still referenced by stored ciphertext",
            remaining: error.remaining,
          });
          return;
        }
        console.error("PII KEY ROTATION RETIRE ERROR:", error);
        res.status(500).json({ error: "Failed to retire PII key version" });
      }
    },
  );

  return router;
}
