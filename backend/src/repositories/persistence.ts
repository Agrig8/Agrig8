import { PrismaClient } from "@prisma/client";
import crypto from "crypto";
import { prisma as defaultPrisma } from "../lib/db";
import { TOKEN_CONFIG } from "../config/token";

export type TradeEventType =
    | "CREATED"
    | "FUNDED"
    | "MANIFEST_SUBMITTED"
    | "VIDEO_SUBMITTED"
    | "DELIVERY_CONFIRMED"
    | "DISPUTE_INITIATED"
    | "EVIDENCE_SUBMITTED"
    | "RESOLVED"
    | "COMPLETED";

export interface TradeEvent {
    eventType: TradeEventType;
    timestamp: Date;
    actor: string;
    metadata: Record<string, unknown>;
}

export interface AuditIntegrityMetadata {
    algorithm: "ed25519";
    keyId: string;
    payloadHash: string;
    signature: string;
}

export interface CanonicalAuditPayload {
    tradeId: string;
    generatedAt: string;
    events: Array<{
        eventType: TradeEventType;
        timestamp: string;
        actor: string;
        metadata: Record<string, unknown>;
    }>;
}

export class AuditTrailAccessDeniedError extends Error {
    status = 403;
    constructor() {
        super("Access denied: you are not a party to this trade");
        this.name = "AuditTrailAccessDeniedError";
    }
}

export class AuditTrailTradeNotFoundError extends Error {
    status = 404;
    constructor() {
        super("Trade not found");
        this.name = "AuditTrailTradeNotFoundError";
    }
}

export class AuditSigningConfigError extends Error {
    status = 500;
    constructor(message = "Audit signing configuration is invalid") {
        super(message);
        this.name = "AuditSigningConfigError";
    }
}

type AuditDatabase = {
    trade: Pick<PrismaClient["trade"], "findUnique">;
    tradeEvidence: Pick<PrismaClient["tradeEvidence"], "findMany">;
    deliveryManifest: Pick<PrismaClient["deliveryManifest"], "findUnique">;
    dispute: Pick<PrismaClient["dispute"], "findUnique">;
};

export class AuditTrailService {
    constructor(private readonly prisma: AuditDatabase = defaultPrisma as unknown as AuditDatabase) { }

    async getTradeHistory(tradeId: string, callerAddress: string): Promise<TradeEvent[]> {
        const trade = await this.prisma.trade.findUnique({
            where: { tradeId },
        });

        if (!trade) throw new AuditTrailTradeNotFoundError();

        const caller = callerAddress.toLowerCase();
        if (
            trade.buyerAddress.toLowerCase() !== caller &&
            trade.sellerAddress.toLowerCase() !== caller
        ) {
            throw new AuditTrailAccessDeniedError();
        }

        const events: TradeEvent[] = [];

        // CREATED event — from trade.createdAt
        events.push({
            eventType: "CREATED",
            timestamp: trade.createdAt,
            actor: trade.buyerAddress,
            metadata: { tradeId },
        });

        return events;
    }

    buildCanonicalPayload(tradeId: string, events: TradeEvent[]): CanonicalAuditPayload {
        return {
            tradeId,
            generatedAt: new Date().toISOString(),
            events: events.map((event) => ({
                eventType: event.eventType,
                timestamp: event.timestamp.toISOString(),
                actor: event.actor,
                metadata: event.metadata,
            })),
        };
    }

    signPayload(payload: CanonicalAuditPayload): AuditIntegrityMetadata {
        const keyId = process.env.AUDIT_SIGNING_KEY_ID;
        const privateKeyPem = process.env.AUDIT_SIGNING_PRIVATE_KEY_PEM;

        if (!keyId || !privateKeyPem) {
            throw new AuditSigningConfigError("AUDIT_SIGNING_KEY_ID and AUDIT_SIGNING_PRIVATE_KEY_PEM are required");
        }

        const payloadBytes = Buffer.from(JSON.stringify(payload), "utf8");
        const payloadHash = crypto.createHash("sha256").update(payloadBytes).digest("hex");
        const privateKey = crypto.createPrivateKey(privateKeyPem);
        const signature = crypto.sign(null, payloadBytes, privateKey).toString("base64");

        return {
            algorithm: "ed25519",
            keyId,
            payloadHash,
            signature,
        };
    }

    verifyPayload(payload: CanonicalAuditPayload, signatureBase64: string): boolean {
        const publicKeyPem = process.env.AUDIT_SIGNING_PUBLIC_KEY_PEM;
        if (!publicKeyPem) {
            throw new AuditSigningConfigError("AUDIT_SIGNING_PUBLIC_KEY_PEM is required");
        }

        const payloadBytes = Buffer.from(JSON.stringify(payload), "utf8");
        const signature = Buffer.from(signatureBase64, "base64");
        const publicKey = crypto.createPublicKey(publicKeyPem);
        return crypto.verify(null, payloadBytes, publicKey, signature);
    }
}
