import type { StellarNetwork } from '../config/stellarNetwork';
import type { WalletDisconnectReason } from '../stores/authStore';

/**
 * Wallet connection copy, kept in one place so it can move into the
 * translation catalog (issue #339).
 */
export const WALLET_MESSAGES = {
  networkQuestion: 'Which network is your wallet on?',
  networkHint: "You can find this in your wallet's settings.",
  networkRequired: 'Choose the network your wallet is on first.',
  appNetworkUnknown:
    'This version of the app has no valid Stellar network set, so it cannot connect a wallet. Please contact support.',
  networkMismatch: (app: StellarNetwork, wallet: StellarNetwork) =>
    `The app is on ${app}, but your wallet is on ${wallet}. Switch your wallet to ${app}, then connect again.`,
} as const;

export const NETWORK_LABELS: Record<StellarNetwork, string> = {
  testnet: 'Testnet',
  public: 'Public',
};

export const RECONNECT_MESSAGES: Record<WalletDisconnectReason, string> = {
  expired: 'Your session expired. Reconnect your wallet to continue.',
  disconnected: 'Your wallet was disconnected. Please reconnect to resume.',
  network_mismatch: 'Network mismatch detected. Reconnect your wallet on the correct network.',
};
