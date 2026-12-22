import { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Alert,
} from 'react-native';
import type { StackScreenProps } from '@react-navigation/stack';
import type { RootStackParamList } from '../types/navigation';
import { useAuthStore } from '../stores/authStore';
import { authApi } from '../api/auth';
import { getAppNetwork, STELLAR_NETWORKS, type StellarNetwork } from '../config/stellarNetwork';
import { NETWORK_LABELS, RECONNECT_MESSAGES, WALLET_MESSAGES } from '../constants/walletMessages';
import { spacing } from '../constants/theme';

import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
type Props = StackScreenProps<RootStackParamList, 'WalletConnect'>;

/** Why a wallet on this network cannot connect, or `null` if it can (issue #341). */
function networkProblem(wallet: StellarNetwork | null): string | null {
  const app = getAppNetwork();
  if (!app) return WALLET_MESSAGES.appNetworkUnknown;
  if (!wallet) return WALLET_MESSAGES.networkRequired;
  return wallet === app ? null : WALLET_MESSAGES.networkMismatch(app, wallet);
}

export default function WalletConnectScreen({ navigation }: Props) {
  const { contentStyle } = useResponsiveLayout();
  const [connecting, setConnecting] = useState(false);
  const [walletNetwork, setWalletNetwork] = useState<StellarNetwork | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { setWalletAddress, setToken, disconnectReason, clearDisconnectReason } = useAuthStore();

  const handleNetworkChange = (network: StellarNetwork) => {
    setWalletNetwork(network);
    setProblem(networkProblem(network));
  };

  const handleConnect = async () => {
    // Stop here, before any request, if the wallet is on the wrong network.
    const found = networkProblem(walletNetwork);
    setProblem(found);
    if (found) return;

    setConnecting(true);
    try {
      // @stellar/freighter-api is browser-only; on mobile we prompt for manual address entry
      // In a production build this would use a deep-link wallet (e.g. LOBSTR, xBull)
      Alert.prompt(
        'Enter Wallet Address',
        'Paste your Stellar wallet public key (G…)',
        async (address) => {
          if (!address?.startsWith('G') || address.length < 56) {
            Alert.alert('Invalid address', 'Please enter a valid Stellar public key.');
            setConnecting(false);
            return;
          }

          try {
            const { challenge } = await authApi.generateChallenge(address);
            // On mobile we cannot sign with Freighter; we use the challenge as a demo token
            const { token } = await authApi.verifyChallenge(address, challenge);
            await setToken(token);
            setWalletAddress(address);
            navigation.replace('TradeList');
          } catch (err: unknown) {
            Alert.alert('Connection failed', (err as Error)?.message ?? 'Unknown error');
          } finally {
            setConnecting(false);
          }
        },
        'plain-text'
      );
    } catch {
      setConnecting(false);
    }
  };

  return (
    <View style={[styles.container, contentStyle]}>
      {disconnectReason ? (
        <View style={styles.reconnectBanner} accessibilityRole="alert" testID="reconnect-banner">
          <Text style={styles.reconnectBannerText}>{RECONNECT_MESSAGES[disconnectReason]}</Text>
          <TouchableOpacity
            style={styles.dismissButton}
            onPress={clearDisconnectReason}
            accessibilityRole="button"
            accessibilityLabel="Dismiss reconnect notice"
            testID="reconnect-banner-dismiss"
          >
            <Text style={styles.reconnectDismiss}>✕</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      <View style={styles.hero}>
        <Text style={styles.logo}>🌾</Text>
        <Text style={styles.title}>Amana</Text>
        <Text style={styles.subtitle}>Trust as a Service{'\n'}for Agricultural Products</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Connect your Stellar Wallet</Text>
        <Text style={styles.cardBody}>
          Link your wallet to start trading securely with escrow-backed protection.
        </Text>

        <Text style={styles.question}>{WALLET_MESSAGES.networkQuestion}</Text>
        <Text style={styles.hint}>{WALLET_MESSAGES.networkHint}</Text>
        <View
          style={styles.networkRow}
          accessibilityRole="radiogroup"
          accessibilityLabel={WALLET_MESSAGES.networkQuestion}
        >
          {STELLAR_NETWORKS.map((network) => {
            const checked = network === walletNetwork;
            return (
              <TouchableOpacity
                key={network}
                style={[styles.networkOption, checked && styles.networkOptionChecked]}
                onPress={() => handleNetworkChange(network)}
                disabled={connecting}
                accessibilityRole="radio"
                accessibilityLabel={NETWORK_LABELS[network]}
                accessibilityState={{ checked, disabled: connecting }}
                testID={`wallet-network-${network}`}
              >
                <Text style={[styles.networkText, checked && styles.networkTextChecked]}>
                  {NETWORK_LABELS[network]}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {problem ? (
          <Text
            style={styles.problem}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            testID="wallet-network-problem"
          >
            {problem}
          </Text>
        ) : null}

        <TouchableOpacity
          style={[styles.button, connecting && styles.buttonDisabled]}
          onPress={handleConnect}
          disabled={connecting}
          accessibilityRole="button"
          accessibilityLabel="Connect Wallet"
          accessibilityState={{ disabled: connecting, busy: connecting }}
          testID="connect-wallet-btn"
        >
          {connecting ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>Connect Wallet</Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f0f4f0',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  hero: {
    alignItems: 'center',
    marginBottom: spacing.xxl,
  },
  logo: {
    fontSize: 64,
    marginBottom: 8,
  },
  title: {
    fontSize: 36,
    fontWeight: 'bold',
    color: '#1a3a1a',
  },
  subtitle: {
    fontSize: 16,
    color: '#4a6a4a',
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 24,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: spacing.lg,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 3,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1a3a1a',
    marginBottom: spacing.sm,
  },
  cardBody: {
    fontSize: 14,
    color: '#555',
    lineHeight: 22,
    marginBottom: spacing.lg,
  },
  question: { fontSize: 14, fontWeight: '600', color: '#1a3a1a' },
  hint: { fontSize: 13, color: '#555', marginTop: spacing.xs },
  networkRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginVertical: spacing.md },
  networkOption: {
    flexGrow: 1,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#4a6a4a',
  },
  networkOptionChecked: { backgroundColor: '#2d6a2d', borderColor: '#2d6a2d' },
  networkText: { fontSize: 14, fontWeight: '600', color: '#1a3a1a' },
  networkTextChecked: { color: '#fff' },
  problem: { fontSize: 14, lineHeight: 20, color: '#8a2a1f', marginBottom: spacing.md },
  dismissButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  button: {
    backgroundColor: '#2d6a2d',
    borderRadius: 8,
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: 14,
    alignItems: 'center',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  reconnectBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    borderLeftWidth: 4,
    borderLeftColor: '#D97706',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 12,
    gap: 8,
  },
  reconnectBannerText: {
    flex: 1,
    fontSize: 13,
    color: '#92400E',
    lineHeight: 19,
  },
  reconnectDismiss: {
    fontSize: 16,
    color: '#92400E',
    fontWeight: '700',
    padding: 4,
  },
});
