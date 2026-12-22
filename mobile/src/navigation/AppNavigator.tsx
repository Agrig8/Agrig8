import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import { getStateFromPath, NavigationContainer } from '@react-navigation/native';
import { createStackNavigator } from '@react-navigation/stack';
import type { LinkingOptions, NavigationContainerRef } from '@react-navigation/native';
import { ActivityIndicator, Linking, View } from 'react-native';

import type { RootStackParamList } from '../types/navigation';
import WalletConnectScreen from '../screens/WalletConnectScreen';
import TradeListScreen from '../screens/TradeListScreen';
import TradeDetailScreen from '../screens/TradeDetailScreen';
import DisputeDetailScreen from '../screens/DisputeDetailScreen';
import CreateTradeScreen from '../screens/CreateTradeScreen';
import EvidenceCaptureScreen from '../screens/EvidenceCaptureScreen';
import VaultDashboard from '../screens/VaultDashboard';
import GoalContributionHistoryScreen from '../screens/GoalContributionHistoryScreen';
import ReputationHistoryScreen from '../screens/ReputationHistoryScreen';
import NotificationsInboxScreen from '../screens/NotificationsInboxScreen';
import AboutScreen from '../screens/AboutScreen';
import NotificationPreferencesScreen from '../screens/NotificationPreferencesScreen';
import SecuritySettingsScreen from '../screens/SecuritySettingsScreen';
import { useDeepLink } from '../hooks/useDeepLink';
import { useAuthStore } from '../stores/authStore';
import {
  getInitialNotificationData,
  setupNotificationListeners,
} from '../services/notification.service';
import { targetForNotification } from '../services/notificationRouting';

// Admin screens are lazy-loaded and only registered for admin users (issue #100).
// This keeps the initial JS bundle smaller for the vast majority of users who
// never access the admin area.
const AdminStreamsOverviewScreen = lazy(
  () => import('../screens/AdminStreamsOverviewScreen'),
);
const AdminTradesBatchScreen = lazy(
  () => import('../screens/AdminTradesBatchScreen'),
);
const AdminContractScreen = lazy(
  () => import('../screens/AdminContractScreen'),
);
const AdminFeaturesScreen = lazy(
  () => import('../screens/AdminFeaturesScreen'),
);
const AdminActionSuccessScreen = lazy(
  () => import('../screens/AdminActionSuccessScreen'),
);
import {
  LINK_PREFIXES,
  LINKING_SCREEN_CONFIG,
  parseDeepLink,
  requiresAuth,
} from '../constants/links';

const Stack = createStackNavigator<RootStackParamList>();

/**
 * Deep linking configuration (issue #261). Path <-> screen mapping is the
 * shared table in constants/links.ts so the web app and hosted
 * apple-app-site-association / assetlinks.json stay consistent.
 *
 * `getStateFromPath` runs our own parser first: an unrecognised link falls
 * through to react-navigation's default (which no-ops to the initial route
 * rather than crashing), and a link that needs auth while signed out resolves
 * to WalletConnect — useDeepLink parks the real target and resumes it on login.
 */
function makeLinking(isAuthenticated: boolean): LinkingOptions<RootStackParamList> {
  return {
    prefixes: LINK_PREFIXES,
    config: { screens: LINKING_SCREEN_CONFIG },
    getStateFromPath: (path, options) => {
      const target = parseDeepLink(path);
      if (target && requiresAuth(target) && !isAuthenticated) {
        // Land on WalletConnect; useDeepLink parks the real target and
        // resumes it once a token appears (login-then-continue).
        return { routes: [{ name: 'WalletConnect' }] };
      }
      return getStateFromPath(path, options);
    },
  };
}

interface AppNavigatorProps {
  isAuthenticated: boolean;
  /** When true the admin screen stack is registered and lazy-loaded (issue #100). */
  isAdmin?: boolean;
}

export function AppNavigator({ isAuthenticated, isAdmin = false }: AppNavigatorProps) {
  const { handleUrl, handleDeepLink, resumePendingDeepLink } = useDeepLink();
  const navRef = useRef<NavigationContainerRef<RootStackParamList> | null>(null);
  const disconnectReason = useAuthStore((state) => state.disconnectReason);
  const linking = useMemo(() => makeLinking(isAuthenticated), [isAuthenticated]);

  // Cold start: route (or park) the URL the app was opened with.
  useEffect(() => {
    Linking.getInitialURL().then((url) => handleUrl(url, navRef.current));
    // Warm start: route links received while the app is running.
    const sub = Linking.addEventListener('url', ({ url }) => handleUrl(url, navRef.current));
    return () => sub.remove();
  }, [handleUrl]);

  // Push notification taps (issue #259): open the trade the push is about,
  // or fall back to home when the payload has no usable trade id. Routed
  // through useDeepLink so a tap while signed out is parked until login.
  useEffect(() => {
    let cancelled = false;
    getInitialNotificationData().then((data) => {
      if (!cancelled && data) handleDeepLink(targetForNotification(data), navRef.current);
    });
    const unsubscribe = setupNotificationListeners((data) =>
      handleDeepLink(targetForNotification(data), navRef.current),
    );
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [handleDeepLink]);

  // The session ended by itself: go to the connect screen, which explains why
  // (issue #341). A normal logout has no reason and navigates on its own.
  useEffect(() => {
    if (!isAuthenticated && disconnectReason) {
      navRef.current?.resetRoot({ index: 0, routes: [{ name: 'WalletConnect' }] });
    }
  }, [isAuthenticated, disconnectReason]);

  // Login-then-continue: replay a parked link once authenticated.
  useEffect(() => {
    if (isAuthenticated) {
      resumePendingDeepLink(navRef.current);
    }
  }, [isAuthenticated, resumePendingDeepLink]);

  return (
    <NavigationContainer
      ref={navRef}
      linking={linking}
      fallback={null}
      onReady={() => {
        if (isAuthenticated) {
          resumePendingDeepLink(navRef.current);
        }
      }}
    >
      <Stack.Navigator
        initialRouteName={isAuthenticated ? 'TradeList' : 'WalletConnect'}
        screenOptions={{ headerShown: false }}
      >
        <Stack.Screen name="WalletConnect" component={WalletConnectScreen} />
        <Stack.Screen name="TradeList" component={TradeListScreen} />
        <Stack.Screen name="TradeDetail" component={TradeDetailScreen} />
        <Stack.Screen name="DisputeDetail" component={DisputeDetailScreen} />
        <Stack.Screen name="CreateTrade" component={CreateTradeScreen} />
        <Stack.Screen name="EvidenceCapture" component={EvidenceCaptureScreen} />
        <Stack.Screen name="VaultDashboard" component={VaultDashboard} />
        <Stack.Screen name="GoalContributionHistory" component={GoalContributionHistoryScreen} />
        <Stack.Screen name="ReputationHistory" component={ReputationHistoryScreen} />
        {isAdmin && (
          <Suspense
            fallback={
              <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                <ActivityIndicator size="large" color="#2d6a2d" />
              </View>
            }
          >
            <Stack.Screen name="AdminStreamsOverview" component={AdminStreamsOverviewScreen} />
            <Stack.Screen name="AdminTradesBatch" component={AdminTradesBatchScreen} />
            <Stack.Screen name="AdminContract" component={AdminContractScreen} />
            <Stack.Screen name="AdminFeatures" component={AdminFeaturesScreen} />
            <Stack.Screen name="AdminActionSuccess" component={AdminActionSuccessScreen} />
          </Suspense>
        )}
        <Stack.Screen name="NotificationsInbox" component={NotificationsInboxScreen} />
        <Stack.Screen name="About" component={AboutScreen} />
        <Stack.Screen name="NotificationPreferences" component={NotificationPreferencesScreen} />
        <Stack.Screen name="SecuritySettings" component={SecuritySettingsScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
