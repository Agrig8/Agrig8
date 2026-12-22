import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { checkSessionValidity } from '@/lib/wallet-connection-state';

interface WalletState {
  publicKey: string | null;
  network: string;
  balances: Record<string, string>;
  isConnected: boolean;
  isConnecting: boolean;
  /** Key of the last successfully connected wallet address (persisted). */
  lastConnectedKey: string | null;
  /** Network of the last successfully connected wallet (persisted). */
  lastConnectedNetwork: string;
  connect: (publicKey: string, network: string) => void;
  disconnect: () => void;
  setBalances: (balances: Record<string, string>) => void;
  reset: () => void;
  /**
   * Attempt a non-destructive reconnect using a live provider identity check.
   * If the persisted identity is valid, restores the connected state.
   * If stale or refused, silently leaves the store disconnected.
   */
  tryReconnect: (liveAddress: string | null, liveNetwork: string | null) => void;
}

export const useWalletStore = create<WalletState>()(
  persist(
    (set, get) => ({
      publicKey: null,
      network: 'public',
      balances: {},
      isConnected: false,
      isConnecting: false,
      lastConnectedKey: null,
      lastConnectedNetwork: 'public',

      connect: (publicKey: string, network: string) => {
        set({
          publicKey,
          network,
          isConnected: true,
          isConnecting: false,
          lastConnectedKey: publicKey,
          lastConnectedNetwork: network,
        });
      },

      disconnect: () => {
        set({
          publicKey: null,
          network: 'public',
          balances: {},
          isConnected: false,
          isConnecting: false,
        });
      },

      setBalances: (balances: Record<string, string>) => {
        set({ balances });
      },

      reset: () => {
        set({
          publicKey: null,
          network: 'public',
          balances: {},
          isConnected: false,
          isConnecting: false,
          lastConnectedKey: null,
          lastConnectedNetwork: 'public',
        });
      },

      tryReconnect: (liveAddress: string | null, liveNetwork: string | null) => {
        const { lastConnectedKey, lastConnectedNetwork } = get();
        const validity = checkSessionValidity(
          { publicKey: lastConnectedKey, network: lastConnectedNetwork },
          { address: liveAddress, network: liveNetwork },
        );

        if (validity === 'valid' && liveAddress) {
          set({
            publicKey: liveAddress,
            network: liveNetwork ?? lastConnectedNetwork,
            isConnected: true,
            isConnecting: false,
          });
        } else if (validity === 'stale') {
          // Invalidate the stale session silently — user must reconnect manually.
          set({
            publicKey: null,
            isConnected: false,
            isConnecting: false,
            lastConnectedKey: null,
          });
        }
        // "empty" → nothing stored, nothing to do.
      },
    }),
    {
      name: 'amana_wallet_store',
      storage: createJSONStorage(() =>
        typeof window !== 'undefined'
          ? window.localStorage
          : (null as unknown as Storage),
      ),
      partialize: (state) => ({
        publicKey: state.publicKey,
        network: state.network,
        lastConnectedKey: state.lastConnectedKey,
        lastConnectedNetwork: state.lastConnectedNetwork,
      }),
      onRehydrateStorage: () => (state) => {
        if (state && state.publicKey) {
          state.isConnected = true;
        }
      },
    },
  ),
);
