import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Linking, Pressable } from 'react-native';
import * as Notifications from 'expo-notifications';
import { HELP_URL } from '../constants/support';

import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

// ---------------------------------------------------------------------------
// Skeleton helpers
// ---------------------------------------------------------------------------

function SkeletonBox({ width, height, style }: { width: number | string; height: number; style?: object }) {
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[styles.skeleton, { width: width as number, height }, style]}
    />
  );
}

function HomeLoadingSkeleton() {
  return (
    <ScrollView contentContainerStyle={styles.container} accessibilityLabel="Loading home screen">
      {/* Header skeleton */}
      <View style={styles.header}>
        <SkeletonBox width="55%" height={36} style={{ marginBottom: 10 }} />
        <SkeletonBox width="80%" height={18} />
      </View>

      {/* Summary card skeletons */}
      {[0, 1].map((i) => (
        <View key={i} style={styles.content}>
          <SkeletonBox width="45%" height={18} style={{ marginBottom: 12 }} />
          <SkeletonBox width="100%" height={14} style={{ marginBottom: 8 }} />
          <SkeletonBox width="90%" height={14} style={{ marginBottom: 8 }} />
          <SkeletonBox width="70%" height={14} />
        </View>
      ))}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export default function HomeScreen() {
  const { contentStyle } = useResponsiveLayout();
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        console.log('Notification received:', response);
      }
    );

    // Simulate the brief initial data-fetch delay that would occur when
    // real summary data is loaded (e.g. portfolio totals, recent activity).
    // The timeout is intentionally short (800 ms) so the skeleton is only
    // visible on slow connections / cold app launches.
    const timer = setTimeout(() => setLoading(false), 800);

    return () => {
      subscription.remove();
      clearTimeout(timer);
    };
  }, []);

  if (loading) {
    return <HomeLoadingSkeleton />;
  }

  return (
    <ScrollView contentContainerStyle={[styles.container, contentStyle]}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">Stellar Mobile</Text>
        <Text style={styles.subtitle}>Trust as a Service for Agricultural Products</Text>
      </View>

      <View style={styles.content}>
        <Text style={styles.sectionTitle}>Getting Started</Text>
        <Text style={styles.text}>
          This is your Stellar mobile application. Connect your Stellar wallet to begin trading securely.
        </Text>
      </View>

      <View style={styles.content}>
        <Text style={styles.sectionTitle}>About &amp; Help</Text>
        <Text style={styles.text}>Questions about fees, disputes or cNGN? Read the FAQ or contact support.</Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Open Help and FAQ"
          onPress={() => Linking.openURL(HELP_URL)}
          style={styles.link}
          testID="help-faq-link"
        >
          <Text style={styles.linkText}>Help &amp; FAQ</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: '#f5f5f5',
    padding: 20,
  },
  header: {
    marginBottom: 40,
    marginTop: 40,
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    color: '#666',
  },
  content: {
    backgroundColor: '#fff',
    borderRadius: 8,
    padding: 20,
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#333',
    marginBottom: 12,
  },
  text: {
    fontSize: 14,
    color: '#555',
    lineHeight: 22,
  },
  link: {
    minHeight: 44,
    justifyContent: 'center',
    marginTop: 12,
    paddingVertical: 8,
  },
  linkText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#7a5210',
  },
  skeleton: {
    backgroundColor: '#e5e7eb',
    borderRadius: 6,
  },
});
