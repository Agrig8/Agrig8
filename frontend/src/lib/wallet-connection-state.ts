/**
 * Wallet connection state detection helpers.
 *
 * Provides stale-session detection by comparing a persisted identity claim
 * (public key + network) against the live wallet provider state at reconnect
 * time. Framework-free so the full logic is unit-testable without rendering.
 */

export interface PersistedWalletIdentity {
  publicKey: string | null;
  network: string;
}

export interface LiveWalletIdentity {
  address: string | null;
  network: string | null;
}

export type SessionValidity =
  | "valid"       // persisted identity matches live provider — safe to restore
  | "stale"       // address or network mismatch — must disconnect first
  | "empty";      // nothing was persisted — no reconnect needed

/**
 * Compare a previously-persisted wallet identity against the live provider
 * identity reported at startup. Returns whether the stored session is still
 * valid, stale (mismatch), or empty (nothing stored).
 */
export function checkSessionValidity(
  persisted: PersistedWalletIdentity,
  live: LiveWalletIdentity,
): SessionValidity {
  if (!persisted.publicKey) {
    return "empty";
  }

  const keysMatch = persisted.publicKey === live.address;
  const networksMatch =
    live.network === null ||
    persisted.network.toUpperCase() === live.network.toUpperCase();

  if (keysMatch && networksMatch) {
    return "valid";
  }

  return "stale";
}

/**
 * Returns true when the wallet provider's reported network differs from the
 * app's expected network (NEXT_PUBLIC_STELLAR_NETWORK).
 */
export function isNetworkMismatch(
  walletNetwork: string | null | undefined,
  appNetwork: string,
): boolean {
  if (!walletNetwork) return false;
  return walletNetwork.toUpperCase() !== appNetwork.toUpperCase();
}
