#!/usr/bin/env node
/**
 * Dev wallet helper and smoke test for docs/api/getting-started.md.
 *
 * Usage:
 *   node scripts/api-smoke.mjs address <buyer|seller|mediator>
 *   node scripts/api-smoke.mjs sign <buyer|seller|mediator> <challenge>
 *   node scripts/api-smoke.mjs                 # run the guide's local steps
 *
 * Env: API_URL (default http://localhost:4000/api/v1)
 * Exit codes: 0 = every step returned the documented status, 1 = one did not.
 *
 * The dev wallets are derived from public phrases, so anyone can sign as them.
 * Never fund them or use them outside a local stack.
 */
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { pathToFileURL } from "node:url";

const ROLES = ["buyer", "seller", "mediator"];
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** DER prefix that turns a raw 32-byte Ed25519 seed into a PKCS#8 key. */
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
/** Stellar version byte for account public keys ("G..."). */
const ACCOUNT_VERSION = 6 << 3;

function devKey(role) {
  if (!ROLES.includes(role)) throw new Error(`role must be one of: ${ROLES.join(", ")}`);
  const seed = createHash("sha256").update(`innov8 local dev ${role}`).digest();
  return createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
}

function crc16(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
    }
  }
  return crc;
}

/** Encodes a raw Ed25519 public key as a Stellar "G..." address. */
export function encodeAddress(publicKey) {
  const payload = Buffer.concat([Buffer.from([ACCOUNT_VERSION]), publicKey]);
  const checksum = Buffer.alloc(2);
  checksum.writeUInt16LE(crc16(payload));
  const bits = [...payload, ...checksum].map((b) => b.toString(2).padStart(8, "0")).join("");
  return bits.match(/.{5}/g).map((chunk) => BASE32[parseInt(chunk, 2)]).join("");
}

export function devAddress(role) {
  const spki = createPublicKey(devKey(role)).export({ format: "der", type: "spki" });
  return encodeAddress(spki.subarray(-32));
}

export function signChallenge(role, challenge) {
  return sign(null, Buffer.from(challenge, "utf8"), devKey(role)).toString("base64url");
}

async function smoke() {
  const base = process.env.API_URL ?? "http://localhost:4000/api/v1";
  let token;

  async function check(name, method, path, expected, body, verify = () => true) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (res.status !== expected || !verify(json)) {
      throw new Error(`${name}: expected ${expected}, got ${res.status} ${JSON.stringify(json)}`);
    }
    console.log(`✓ ${name} (${res.status})`);
    return json;
  }

  const walletAddress = devAddress("buyer");
  const { challenge } = await check("request challenge", "POST", "/auth/challenge", 200, {
    walletAddress,
  });
  ({ token } = await check("verify signature", "POST", "/auth/verify", 200, {
    walletAddress,
    signedChallenge: signChallenge("buyer", challenge),
  }));

  await check("list trades", "GET", "/trades?status=FUNDED", 200, undefined, (r) =>
    r.items?.some((t) => t.tradeId === "demo_funded"),
  );
  await check("list evidence", "GET", "/trades/demo_disputed/evidence", 200);
  await check("schedule tranches", "POST", "/trades/demo_funded/schedule", 201, {
    milestones: [
      { milestoneIndex: 0, amountUsdc: "100", dueAt: "2026-01-01T00:00:00Z" },
      { milestoneIndex: 1, amountUsdc: "150", dueAt: "2030-01-01T00:00:00Z" },
    ],
  });
  await check("release before delivery is refused", "POST", "/trades/demo_funded/release", 400,
    undefined, (r) => r.code === "TRADE_INVALID_STATUS");
  await check("verify schedule", "GET", "/trades/demo_funded/schedule", 200, undefined,
    (r) => r.milestoneCount === 2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, role, challenge] = process.argv.slice(2);
  try {
    if (command === "address") console.log(devAddress(role));
    else if (command === "sign" && challenge) console.log(signChallenge(role, challenge));
    else if (command === undefined) await smoke();
    else throw new Error("usage: api-smoke.mjs [address <role> | sign <role> <challenge>]");
  } catch (error) {
    console.error(`✗ ${error.message}`);
    process.exit(1);
  }
}
