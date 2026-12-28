import crypto from "crypto";
import { env } from "../config/env";
import { recordPiiDecryptAccess } from "../lib/piiAudit";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const DEFAULT_KEY_VERSION = "v1";

export interface DecryptAuditContext {
  actorId?: string;
  actorType?: string;
  recordType?: string;
  recordId?: string;
  reason?: string;
  purpose?: string;
}

export interface KeyVersionState {
  version: string;
  status: "active" | "retiring" | "retired";
  createdAt: string;
  retiredAt?: string;
}

export class EncryptionService {
  private readonly keyVersions = new Map<string, KeyVersionState>();

  constructor(private readonly masterSecret: string = env.JWT_SECRET) {
    this.keyVersions.set(DEFAULT_KEY_VERSION, {
      version: DEFAULT_KEY_VERSION,
      status: "active",
      createdAt: new Date(0).toISOString(),
    });
  }

  encrypt(plaintext: string, tradeId: string, keyVersion: string = this.getActiveKeyVersion()): string {
    this.assertKeyUsableForEncrypt(keyVersion);
    const key = this.deriveKey(tradeId, keyVersion);
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();

    return [
      keyVersion,
      this.saltFor(tradeId, keyVersion).toString("hex"),
      iv.toString("hex"),
      encrypted.toString("hex"),
      tag.toString("hex"),
    ].join(":");
  }

  decrypt(ciphertext: string, tradeId: string, audit?: DecryptAuditContext): string {
    const payload = this.parsePayload(ciphertext);
    this.assertKeyUsableForDecrypt(payload.keyVersion);
    const key = this.deriveKey(tradeId, payload.keyVersion);
    const iv = Buffer.from(payload.ivHex, "hex");
    const tag = Buffer.from(payload.tagHex, "hex");
    const cipherText = Buffer.from(payload.ciphertextHex, "hex");

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);

    const plaintext = Buffer.concat([decipher.update(cipherText), decipher.final()]).toString("utf8");

    recordPiiDecryptAccess({
      actorId: audit?.actorId ?? "system",
      actorType: audit?.actorType ?? "system",
      recordType: audit?.recordType ?? "pii_field",
      recordId: audit?.recordId ?? tradeId,
      keyVersion: payload.keyVersion,
      reason: audit?.reason,
      purpose: audit?.purpose ?? "decrypt",
    });

    return plaintext;
  }

  rotateCiphertext(
    ciphertext: string,
    tradeId: string,
    newVersion: string = this.getActiveKeyVersion(),
    audit?: DecryptAuditContext,
  ): string {
    if (!this.isEncryptedPayload(ciphertext)) {
      return this.encrypt(ciphertext, tradeId, newVersion);
    }

    const plaintext = this.decrypt(ciphertext, tradeId, audit);
    return this.encrypt(plaintext, tradeId, newVersion);
  }

  getKeyVersionOf(ciphertext: string): string | null {
    if (!this.isEncryptedPayload(ciphertext)) {
      return null;
    }
    return this.parsePayload(ciphertext).keyVersion;
  }

  getActiveKeyVersion(): string {
    let active: string | null = null;
    for (const state of this.keyVersions.values()) {
      if (state.status === "active") {
        active = state.version;
      }
    }
    return active ?? DEFAULT_KEY_VERSION;
  }

  getKeyVersions(): KeyVersionState[] {
    return Array.from(this.keyVersions.values()).map((state) => ({ ...state }));
  }

  getKeyVersionState(version: string): KeyVersionState | undefined {
    const state = this.keyVersions.get(version);
    return state ? { ...state } : undefined;
  }

  createKeyVersion(version: string): KeyVersionState {
    if (!/^v\d+$/.test(version)) {
      throw new Error(`Invalid key version: ${version}`);
    }
    if (this.keyVersions.has(version)) {
      throw new Error(`Key version already exists: ${version}`);
    }

    const state: KeyVersionState = {
      version,
      status: "active",
      createdAt: new Date().toISOString(),
    };
    this.keyVersions.set(version, state);
    return { ...state };
  }

  markKeyVersionRetiring(version: string): KeyVersionState {
    const state = this.keyVersions.get(version);
    if (!state) {
      throw new Error(`Unknown key version: ${version}`);
    }
    if (state.status === "retired") {
      throw new Error(`Key version already retired: ${version}`);
    }
    state.status = "retiring";
    return { ...state };
  }

  retireKeyVersion(version: string, remainingReferences: number): KeyVersionState {
    const state = this.keyVersions.get(version);
    if (!state) {
      throw new Error(`Unknown key version: ${version}`);
    }
    if (remainingReferences > 0) {
      throw new Error(
        `Cannot retire key version ${version}: ${remainingReferences} ciphertext(s) still reference it`,
      );
    }
    if (version === this.getActiveKeyVersion()) {
      throw new Error(`Cannot retire the active key version: ${version}`);
    }

    state.status = "retired";
    state.retiredAt = new Date().toISOString();
    return { ...state };
  }

  private assertKeyUsableForEncrypt(version: string): void {
    const state = this.keyVersions.get(version);
    if (!state) {
      throw new Error(`Unknown key version: ${version}`);
    }
    if (state.status === "retired") {
      throw new Error(`Key version is retired and cannot be used for encryption: ${version}`);
    }
  }

  private assertKeyUsableForDecrypt(version: string): void {
    const state = this.keyVersions.get(version);
    if (!state) {
      throw new Error(`Unknown key version: ${version}`);
    }
    if (state.status === "retired") {
      throw new Error(`Key version is retired and cannot be used for decryption: ${version}`);
    }
  }

  private deriveKey(tradeId: string, keyVersion: string): Buffer {
    const salt = this.saltFor(tradeId, keyVersion);
    return crypto.pbkdf2Sync(this.masterSecret, salt, 200_000, 32, "sha256");
  }

  private saltFor(tradeId: string, keyVersion: string): Buffer {
    return crypto.createHash("sha256").update(`${this.masterSecret}:${tradeId}:${keyVersion}`).digest();
  }

  private parsePayload(ciphertext: string): {
    keyVersion: string;
    saltHex: string;
    ivHex: string;
    ciphertextHex: string;
    tagHex: string;
  } {
    const parts = ciphertext.split(":");
    if (parts.length !== 5) {
      throw new Error("Invalid encrypted payload");
    }

    const [keyVersion, saltHex, ivHex, ciphertextHex, tagHex] = parts;
    if (!keyVersion || !saltHex || !ivHex || !ciphertextHex || !tagHex) {
      throw new Error("Invalid encrypted payload");
    }

    return { keyVersion, saltHex, ivHex, ciphertextHex, tagHex };
  }

  private isEncryptedPayload(value: string): boolean {
    return /^v\d+:[0-9a-f]+:[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/i.test(value);
  }
}
