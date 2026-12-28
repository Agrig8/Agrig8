import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';

const TOKEN_KEY = 'innov8_token';
const LEGACY_TOKEN_KEY = 'amana_token';
const REFRESH_TOKEN_KEY = 'amana_refresh_token';
const WALLET_ADDRESS_KEY = 'innov8_wallet_address';

/** Save the public address so a session can be renewed after a relaunch (issue #341). */
async function saveWalletAddress(address: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(WALLET_ADDRESS_KEY, address);
  } catch (error) {
    console.error('Failed to save wallet address:', error);
  }
}

/** Reads the token, migrating it from the legacy key so sessions survive the rename. */
export async function readTokenWithMigration(): Promise<string | null> {
  const current = await SecureStore.getItemAsync(TOKEN_KEY);
  if (current) return current;
  const legacy = await SecureStore.getItemAsync(LEGACY_TOKEN_KEY);
  if (!legacy) return null;
  await SecureStore.setItemAsync(TOKEN_KEY, legacy);
  await SecureStore.deleteItemAsync(LEGACY_TOKEN_KEY);
  return legacy;
}

/** Why the current wallet session ended, surfaced so the UI can explain it (issue #63). */
export type WalletDisconnectReason = 'expired' | 'disconnected' | 'network_mismatch';

interface AuthState {
  token: string | null;
  refreshToken: string | null;
  walletAddress: string | null;
  /** True when the authenticated user has the admin role. */
  isAdmin: boolean;
  isLoading: boolean;
  /** Set when a session ends due to a recoverable wallet issue; null during normal use (issue #63). */
  disconnectReason: WalletDisconnectReason | null;
  setToken: (token: string) => Promise<void>;
  setRefreshToken: (refreshToken: string) => Promise<void>;
  setWalletAddress: (address: string) => void;
  setIsAdmin: (isAdmin: boolean) => void;
  getToken: () => Promise<string | null>;
  getRefreshToken: () => Promise<string | null>;
  clearAuth: () => Promise<void>;
  /** Clear credentials and record the disconnect reason so WalletConnectScreen can explain it (issue #63). */
  expireSession: (reason: WalletDisconnectReason) => Promise<void>;
  /** Dismiss the reconnect banner without signing in (issue #63). */
  clearDisconnectReason: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  token: null,
  refreshToken: null,
  walletAddress: null,
  isAdmin: false,
  isLoading: true,
  disconnectReason: null,

  setToken: async (token: string) => {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
    set({ token });
  },

  setRefreshToken: async (refreshToken: string) => {
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken);
    set({ refreshToken });
  },

  setWalletAddress: (address: string) => {
    set({ walletAddress: address });
    void saveWalletAddress(address);
  },

  setIsAdmin: (isAdmin: boolean) => {
    set({ isAdmin });
  },

  getToken: async () => {
    try {
      const token = await readTokenWithMigration();
      const walletAddress = token ? await SecureStore.getItemAsync(WALLET_ADDRESS_KEY) : null;
      set(walletAddress ? { token, walletAddress } : { token });
      return token;
    } catch (error) {
      console.error('Failed to retrieve token:', error);
      return null;
    }
  },

  getRefreshToken: async () => {
    try {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
      set({ refreshToken });
      return refreshToken;
    } catch (error) {
      console.error('Failed to retrieve refresh token:', error);
      return null;
    }
  },

  clearAuth: async () => {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
    await SecureStore.deleteItemAsync(LEGACY_TOKEN_KEY);
    await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
    await SecureStore.deleteItemAsync(WALLET_ADDRESS_KEY);
    set({ token: null, refreshToken: null, walletAddress: null, isAdmin: false, disconnectReason: null });
  },

  expireSession: async (reason: WalletDisconnectReason) => {
    // Sign out in the app even if the device fails to delete a stored value,
    // so the user always reaches the connect screen (issue #341).
    const deletions = await Promise.allSettled(
      [TOKEN_KEY, LEGACY_TOKEN_KEY, REFRESH_TOKEN_KEY, WALLET_ADDRESS_KEY].map((key) =>
        SecureStore.deleteItemAsync(key),
      ),
    );
    if (deletions.some((result) => result.status === 'rejected')) {
      console.error('Failed to delete some stored session values');
    }
    set({ token: null, refreshToken: null, walletAddress: null, isAdmin: false, disconnectReason: reason });
  },

  clearDisconnectReason: () => {
    set({ disconnectReason: null });
  },
}));
