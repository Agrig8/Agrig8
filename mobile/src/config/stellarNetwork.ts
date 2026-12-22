/** Which Stellar network the app and the user's wallet are on (issue #341). */

export const STELLAR_NETWORKS = ['testnet', 'public'] as const;

export type StellarNetwork = (typeof STELLAR_NETWORKS)[number];

/**
 * The network this build talks to, or `null` when it is missing or invalid.
 *
 * Expo only inlines EXPO_PUBLIC_* variables that are read by their full name,
 * so do not look this one up dynamically.
 */
export function getAppNetwork(): StellarNetwork | null {
  const value = process.env.EXPO_PUBLIC_STELLAR_NETWORK?.trim().toLowerCase();
  return STELLAR_NETWORKS.find((network) => network === value) ?? null;
}
