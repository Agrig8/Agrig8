import { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Linking,
  Share,
  StyleSheet,
  TextInput,
  Modal,
  AccessibilityInfo,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StackScreenProps } from '@react-navigation/stack';
import type { RootStackParamList } from '../types/navigation';
import type { Trade, TradeNote, TradeStatus } from '../types/trade';
import { tradeApi } from '../api/trade';
import { offlineService } from '../services/offline.service';
import { useTradeStore } from '../stores/tradeStore';
import { useAuthStore } from '../stores/authStore';
import { AdminErrorBanner } from '../components/AdminErrorBanner';
import { buildSupportMailto } from '../constants/support';
import { webUrlFor } from '../constants/links';
import { formatAmount } from '../utils/formatAmount';
import { guardHighValueAction } from '../services/highValueReauth';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import type { AdminErrorView } from '../api/errors';

type Props = StackScreenProps<RootStackParamList, 'TradeDetail'> & {
  /**
   * Rendered as the right-hand pane of the two-column trade list on tablets
   * (#270): no back button and no top safe-area inset (the list owns them).
   */
  embedded?: boolean;
};

const STATUS_COLORS: Record<TradeStatus, string> = {
  PENDING: '#F59E0B',
  FUNDED: '#3B82F6',
  IN_TRANSIT: '#14B8A6',
  DELIVERED: '#34D399',
  DISPUTED: '#EF4444',
  COMPLETED: '#34D399',
  REFUNDED: '#6B7280',
  EXPIRED: '#6B7280',
};

const STATUS_LABELS: Record<TradeStatus, string> = {
  PENDING: 'Pending',
  FUNDED: 'Funded',
  IN_TRANSIT: 'In Transit',
  DELIVERED: 'Delivered',
  DISPUTED: 'Disputed',
  COMPLETED: 'Completed',
  REFUNDED: 'Refunded',
  EXPIRED: 'Expired',
};

type TimelineStep = {
  label: string;
  done: boolean;
  active: boolean;
};

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const { isLargeText } = useResponsiveLayout();
  return (
    <View style={isLargeText ? styles.infoRowStacked : styles.infoRow} accessible>
      <Text style={isLargeText ? styles.infoLabelStacked : styles.infoLabel}>{label}</Text>
      <Text
        style={[isLargeText ? styles.infoValueStacked : styles.infoValue, mono && styles.mono]}
      >
        {value}
      </Text>
    </View>
  );
}

function ContractCard({ trade }: { trade: Trade }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Contract</Text>
      <InfoRow label="Loss Ratio" value={`Buyer ${trade.buyerLossBps ?? 5000} / Seller ${trade.sellerLossBps ?? 5000} bps`} />
      <InfoRow label="Fee" value="1% (seller)" />
      <InfoRow label="Token" value="cNGN" />
      {trade.commodity && <InfoRow label="Commodity" value={trade.commodity} />}
      {trade.quantity && <InfoRow label="Quantity" value={`${trade.quantity} ${trade.unit ?? ''}`} />}
    </View>
  );
}

function TradeTimeline({ trade }: { trade: Trade }) {
  const statusOrder: TradeStatus[] = ['PENDING', 'FUNDED', 'IN_TRANSIT', 'DELIVERED', 'COMPLETED'];
  const currentIdx = statusOrder.indexOf(trade.status);

  const steps: TimelineStep[] = [
    { label: 'Created', done: true, active: false },
    { label: 'Funded', done: currentIdx >= 1, active: currentIdx === 1 },
    { label: 'In Transit', done: currentIdx >= 2, active: currentIdx === 2 },
    { label: 'Delivered', done: currentIdx >= 3, active: currentIdx === 3 },
    { label: 'Completed', done: currentIdx >= 4, active: currentIdx === 4 },
  ];

  if (trade.status === 'DISPUTED') {
    steps.push({ label: 'Disputed', done: true, active: true });
  }
  if (trade.status === 'REFUNDED') {
    steps.push({ label: 'Refunded', done: true, active: true });
  }
  if (trade.status === 'EXPIRED') {
    steps.push({ label: 'Expired', done: true, active: true });
  }

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Timeline</Text>
      {steps.map((step, i) => (
        <View key={i} style={styles.timelineRow}>
          <View style={styles.timelineDot}>
            {step.done && <View style={[styles.timelineDotInner, step.active && styles.timelineDotActive]} />}
          </View>
          <Text style={[styles.timelineLabel, step.active && styles.timelineLabelActive]}>
            {step.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

function TradeDeadline({ expiresAt }: { expiresAt: string }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(interval);
  }, []);

  const deadlineMs = Date.parse(expiresAt);
  if (!Number.isFinite(deadlineMs)) return null;

  const remainingMs = deadlineMs - now;
  const remainingMinutes = Math.ceil(Math.max(0, remainingMs) / 60_000);
  const days = Math.floor(remainingMinutes / (24 * 60));
  const hours = Math.floor((remainingMinutes % (24 * 60)) / 60);
  const minutes = remainingMinutes % 60;
  const countdown =
    remainingMs <= 0
      ? 'Deadline passed'
      : `${days > 0 ? `${days}d ` : ''}${hours > 0 || days > 0 ? `${hours}h ` : ''}${minutes}m remaining`;
  const localDeadline = new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(deadlineMs));

  return (
    <View style={styles.section} testID="trade-deadline">
      <Text style={styles.sectionTitle}>Trade deadline</Text>
      <Text style={remainingMs <= 0 ? styles.deadlineExpired : styles.deadlineCountdown}>
        {countdown}
      </Text>
      <Text style={styles.deadlineDetails}>Deadline: {localDeadline}</Text>
      <Text style={styles.deadlineDetails}>
        {remainingMs <= 0
          ? 'Deadline passed. Refresh the trade to check whether expiry processing has updated its status.'
          : 'If the trade is still active at this time, the server may expire it according to its current status.'}
      </Text>
    </View>
  );
}

export default function TradeDetailScreen({ route, navigation, embedded = false }: Props) {
  const { tradeId } = route.params;
  const insets = useSafeAreaInsets();
  const { contentStyle, isLargeText } = useResponsiveLayout();
  const { isOffline } = useNetworkStatus();
  const topPad = embedded ? 0 : insets.top;
  const frameStyle = embedded ? undefined : contentStyle;
  const {
    currentTrade,
    isLoading,
    errorView,
    lastActionErrorView,
    fetchTrade,
    confirmDelivery,
    initiateDispute,
    releaseFunds,
    deposit,
    clearErrorView,
  } = useTradeStore();
  const { clearAuth } = useAuthStore();

  const [disputeModalVisible, setDisputeModalVisible] = useState(false);
  const [disputeReason, setDisputeReason] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  // Notes state
  const [notes, setNotes] = useState<TradeNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [noteSubmitting, setNoteSubmitting] = useState(false);
  const [isReduceMotion, setIsReduceMotion] = useState(false);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setIsReduceMotion).catch(() => {});
  }, []);

  const triggerHaptic = useCallback(
    async (type: 'success' | 'warning') => {
      if (isReduceMotion) return;
      try {
        if (type === 'success') {
          await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } else {
          await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        }
      } catch {
        // Devices without haptic hardware silently skip
      }
    },
    [isReduceMotion],
  );

  const loadNotes = useCallback(async () => {
    setNotesLoading(true);
    try {
      const result = await tradeApi.listNotes(tradeId);
      setNotes(result.notes);
    } catch {
      // Offline — no cached notes to show
    } finally {
      setNotesLoading(false);
    }
  }, [tradeId]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  useEffect(() => {
    fetchTrade(tradeId);
  }, [tradeId, fetchTrade]);

  // Action errors take precedence over stale load errors so a
  // background poll doesn't bury a still-relevant mutation banner —
  // mirrors the dual-state pattern used by the admin screens.
  const visibleErrorView: AdminErrorView | null =
    lastActionErrorView ?? errorView;

  const isActionError = lastActionErrorView !== null;

  const openSupportMailto = useCallback(
    (view: AdminErrorView | null) => {
      void Linking.openURL(buildSupportMailto(view, 'trade detail'));
    },
    []
  );

  const handleShare = useCallback(() => {
    if (!currentTrade) return;
    const url = webUrlFor({ screen: 'TradeDetail', params: { tradeId: currentTrade.tradeId } });
    void Share.share({ url, message: `View trade on AmanaVault: ${url}` });
  }, [currentTrade]);

  const handleDeposit = useCallback(() => {
    Alert.alert(
      'Deposit Funds',
      'Send the trade amount to the escrow contract?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Deposit',
          style: 'default',
          onPress: async () => {
            setActionLoading(true);
            await deposit(tradeId);
            setActionLoading(false);
          },
        },
      ]
    );
  }, [tradeId, deposit]);

  const handleConfirmDelivery = useCallback(() => {
    Alert.alert(
      'Confirm Delivery',
      'Are you sure you received the goods in good condition?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          style: 'default',
          onPress: async () => {
            setActionLoading(true);
            // #269: high-value confirmations need a fresh biometric/passcode check.
            const gate = await guardHighValueAction(
              currentTrade?.amountUsdc ?? '',
              'Confirm this high-value delivery',
            );
            if (!gate.ok) {
              setActionLoading(false);
              Alert.alert('Re-authentication required', gate.message);
              return;
            }
            await confirmDelivery(tradeId);
            await triggerHaptic('success');
            setActionLoading(false);
          },
        },
      ]
    );
  }, [tradeId, confirmDelivery, currentTrade?.amountUsdc]);

  const handleReleaseFunds = useCallback(() => {
    Alert.alert(
      'Release Funds',
      'Release funds to the seller? This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Release',
          style: 'destructive',
          onPress: async () => {
            setActionLoading(true);
            const gate = await guardHighValueAction(
              currentTrade?.amountUsdc ?? '',
              'Release funds for this high-value trade',
            );
            if (!gate.ok) {
              setActionLoading(false);
              Alert.alert('Re-authentication required', gate.message);
              return;
            }
            await releaseFunds(tradeId);
            await triggerHaptic('warning');
            setActionLoading(false);
          },
        },
      ]
    );
  }, [tradeId, releaseFunds, currentTrade?.amountUsdc]);

  const handleDisputeSubmit = useCallback(async () => {
    if (!disputeReason.trim()) {
      Alert.alert('Reason required', 'Please describe the issue before submitting a dispute.');
      return;
    }
    setActionLoading(true);
    await initiateDispute(tradeId, disputeReason.trim());
    setActionLoading(false);
    setDisputeModalVisible(false);
    setDisputeReason('');
  }, [tradeId, disputeReason, initiateDispute]);

  const handleAddNote = useCallback(async () => {
    const content = noteInput.trim();
    if (!content) return;
    setNoteSubmitting(true);
    try {
      await tradeApi.addNote(tradeId, content);
      setNoteInput('');
      await loadNotes();
    } catch {
      // Queue offline and optimistically show
      await offlineService.setSecureItem(
        `pending_note_${tradeId}_${Date.now()}`,
        JSON.stringify({ tradeId, content }),
      );
      setNotes((prev) => [
        ...prev,
        {
          id: `offline-${Date.now()}`,
          tradeId,
          authorAddress: 'you',
          content,
          createdAt: new Date().toISOString(),
        },
      ]);
      setNoteInput('');
    } finally {
      setNoteSubmitting(false);
    }
  }, [tradeId, noteInput, loadNotes]);

  const status = currentTrade?.status ?? 'PENDING';
  const canDeposit = status === 'PENDING';
  const canConfirm = status === 'IN_TRANSIT' || status === 'FUNDED';
  const canRelease = status === 'DELIVERED';
  const canDispute =
    status === 'IN_TRANSIT' ||
    status === 'FUNDED' ||
    status === 'DELIVERED';
  const canUploadEvidence = status === 'DISPUTED';
  // These actions are not queued, so they cannot work offline (issue #345).
  const actionsDisabled = actionLoading || isOffline;
  const actionState = { disabled: actionsDisabled, busy: actionLoading };

  if (isLoading && !currentTrade) {
    return (
      <View style={[styles.center, { paddingTop: topPad }]}>
        <ActivityIndicator size="large" color="#2d6a2d" />
      </View>
    );
  }

  if (!currentTrade) {
    // Fallback banner for trades the server won't return (404, removed,
    // etc.). When `errorView` is null (e.g. cold-load race) we surface a
    // synthetic `TRADE_NOT_FOUND` view so the banner buttons are still
    // meaningful; `action === 'go_back'` renders a single "Go back" CTA.
    const notFoundView: AdminErrorView = errorView ?? {
      title: 'Trade not found',
      message:
        'This trade could not be loaded. It may have been completed or removed — go back to your trade list and try again.',
      action: 'go_back',
      code: 'TRADE_NOT_FOUND',
    };

    // Banner wires the same set of hooks as the inline banner below so
    // any action in the map (sign-out, retry, etc.) renders correctly.
    return (
      <View style={[styles.container, frameStyle, { paddingTop: topPad }]}>
        <View style={styles.header}>
          {embedded ? (
            <View style={{ width: 60 }} />
          ) : (
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              testID="back-btn"
              accessible
              accessibilityRole="button"
              accessibilityLabel="Go back"
              style={styles.headerButton}
            >
              <Text style={styles.backText}>← Back</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.headerTitle} accessibilityRole="header">Trade Detail</Text>
          <View style={{ width: 60 }} />
        </View>
        <View style={styles.bannerWrap}>
          <AdminErrorBanner
            view={notFoundView}
            onGoBack={() => navigation.goBack()}
            onRetry={
              notFoundView.action === 'retry' || notFoundView.action === 'wait_then_retry'
                ? () => void fetchTrade(tradeId)
                : undefined
            }
            onSignOut={
              notFoundView.action === 'sign_out_required'
                ? () => void clearAuth()
                : undefined
            }
            onContactSupport={() => openSupportMailto(notFoundView)}
          />
        </View>
      </View>
    );
  }

  const statusColor = STATUS_COLORS[status] ?? '#6B7280';

  return (
    <View style={[styles.container, frameStyle, { paddingTop: topPad }]}>
      {/* Header */}
      <View style={styles.header}>
        {embedded ? (
          <View style={{ width: 60 }} />
        ) : (
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            testID="back-btn"
            accessible
            accessibilityRole="button"
            accessibilityLabel="Go back"
            style={styles.headerButton}
          >
            <Text style={styles.backText}>← Back</Text>
          </TouchableOpacity>
        )}
        <Text style={styles.headerTitle} accessibilityRole="header">Trade Detail</Text>
        <TouchableOpacity
          onPress={handleShare}
          style={[styles.headerButton, { alignItems: 'flex-end' }]}
          testID="share-btn"
          accessible
          accessibilityRole="button"
          accessibilityLabel="Share trade"
        >
          <Text style={styles.shareText}>Share</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {/* Status card */}
        <View style={styles.statusCard}>
          <Text style={styles.tradeIdText}>#{currentTrade.tradeId.slice(0, 12)}…</Text>
          <View
            style={[styles.statusBadge, { backgroundColor: `${statusColor}22` }]}
            accessibilityRole="text"
            accessibilityLabel={`Status: ${STATUS_LABELS[status]}`}
          >
            <Text style={[styles.statusText, { color: statusColor }]}>{STATUS_LABELS[status]}</Text>
          </View>
          <Text style={styles.amountText}>{formatAmount(currentTrade.amountUsdc, 'USDC')} USDC</Text>
          {currentTrade.commodity && (
            <Text style={styles.commodityText}>{currentTrade.commodity}{currentTrade.quantity ? ` — ${currentTrade.quantity} ${currentTrade.unit ?? ''}` : ''}</Text>
          )}
        </View>

        {currentTrade.expiresAt &&
        currentTrade.status !== 'COMPLETED' &&
        currentTrade.status !== 'REFUNDED' &&
        currentTrade.status !== 'EXPIRED' ? (
          <TradeDeadline expiresAt={currentTrade.expiresAt} />
        ) : null}

        {/* Error banner — dual-slot display via `lastActionErrorView
            ?? errorView` above. Successful loads do NOT wipe a stale
            action banner, so we explicitly clear as needed. */}
        {visibleErrorView ? (
          <View style={styles.bannerWrap}>
            <AdminErrorBanner
              view={visibleErrorView}
              // Only offer "Try again" when the error came from a load
              // action; action errors must be re-fired from the action
              // row itself (which the user still sees intact).
              onRetry={
                !isActionError && visibleErrorView.action !== 'go_back'
                  ? () => void fetchTrade(tradeId)
                  : undefined
              }
              onSignOut={
                visibleErrorView.action === 'sign_out_required'
                  ? () => void clearAuth()
                  : undefined
              }
              onGoBack={clearErrorView}
              onContactSupport={() => openSupportMailto(visibleErrorView)}
            />
          </View>
        ) : null}

        {/* Trade info */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Trade Info</Text>
          <InfoRow label="Trade ID" value={currentTrade.tradeId} mono />
          <InfoRow label="Buyer" value={currentTrade.buyerAddress} mono />
          <InfoRow label="Seller" value={currentTrade.sellerAddress} mono />
          {currentTrade.createdAt && (
            <InfoRow label="Created" value={new Date(currentTrade.createdAt).toLocaleDateString()} />
          )}
          {currentTrade.updatedAt && (
            <InfoRow label="Updated" value={new Date(currentTrade.updatedAt).toLocaleDateString()} />
          )}
        </View>

        {/* Contract card */}
        <ContractCard trade={currentTrade} />

        {/* Timeline */}
        <TradeTimeline trade={currentTrade} />

        {/* Notes */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Notes</Text>
          {notesLoading ? (
            <ActivityIndicator size="small" color="#2d6a2d" />
          ) : notes.length === 0 ? (
            <Text style={styles.noActionsText}>No notes yet.</Text>
          ) : (
            notes.map((note) => (
              <View key={note.id} style={styles.noteItem}>
                <Text style={styles.noteAuthor}>{note.authorAddress.slice(0, 10)}…</Text>
                <Text style={styles.noteContent}>{note.content}</Text>
                <Text style={styles.noteDate}>{new Date(note.createdAt).toLocaleDateString()}</Text>
              </View>
            ))
          )}
          <View style={isLargeText ? styles.stacked : styles.noteInputRow}>
            <TextInput
              style={[styles.noteInput, isLargeText && styles.noStretch]}
              placeholder="Add a note…"
              accessibilityLabel="Add a note"
              value={noteInput}
              onChangeText={setNoteInput}
              multiline
              textAlignVertical="top"
            />
            <TouchableOpacity
              style={[styles.noteSubmitBtn, noteSubmitting && styles.btnDisabled]}
              onPress={handleAddNote}
              disabled={noteSubmitting}
              accessibilityRole="button"
              accessibilityLabel="Save note"
              accessibilityState={{ disabled: noteSubmitting, busy: noteSubmitting }}
            >
              {noteSubmitting ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.actionBtnText}>Add</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* Actions */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Actions</Text>

          {isOffline && (canDeposit || canConfirm || canRelease || canDispute) ? (
            <Text style={styles.offlineText} accessibilityLiveRegion="polite">
              You're offline. Trade actions will be available when you reconnect.
            </Text>
          ) : null}

          {canDeposit && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.depositBtn, actionsDisabled && styles.btnDisabled]}
              onPress={handleDeposit}
              disabled={actionsDisabled}
              accessibilityRole="button"
              accessibilityLabel="Deposit funds"
              accessibilityState={actionState}
              testID="deposit-funds-btn"
            >
              {actionLoading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.actionBtnText}>💰 Deposit Funds</Text>
              )}
            </TouchableOpacity>
          )}

          {canConfirm && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.confirmBtn, actionsDisabled && styles.btnDisabled]}
              onPress={handleConfirmDelivery}
              disabled={actionsDisabled}
              accessibilityRole="button"
              accessibilityLabel="Confirm delivery"
              accessibilityState={actionState}
              testID="confirm-delivery-btn"
            >
              {actionLoading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.actionBtnText}>✅ Confirm Delivery</Text>
              )}
            </TouchableOpacity>
          )}

          {canRelease && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.releaseBtn, actionsDisabled && styles.btnDisabled]}
              onPress={handleReleaseFunds}
              disabled={actionsDisabled}
              accessibilityRole="button"
              accessibilityLabel="Release funds"
              accessibilityState={actionState}
              testID="release-funds-btn"
            >
              {actionLoading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.actionBtnText}>💸 Release Funds</Text>
              )}
            </TouchableOpacity>
          )}

          {canDispute && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.disputeBtn, actionsDisabled && styles.btnDisabled]}
              onPress={() => setDisputeModalVisible(true)}
              disabled={actionsDisabled}
              accessibilityRole="button"
              accessibilityLabel="Initiate dispute"
              accessibilityState={actionState}
              testID="initiate-dispute-btn"
            >
              <Text style={styles.actionBtnText}>⚠️ Initiate Dispute</Text>
            </TouchableOpacity>
          )}

          {canUploadEvidence && (
            <TouchableOpacity
              style={[styles.actionBtn, styles.evidenceBtn]}
              onPress={() => navigation.navigate('EvidenceCapture', { tradeId: currentTrade.tradeId })}
              accessibilityRole="button"
              accessibilityLabel="Upload evidence"
            >
              <Text style={styles.actionBtnText}>📹 Upload Evidence</Text>
            </TouchableOpacity>
          )}

          {!canDeposit && !canConfirm && !canRelease && !canDispute && !canUploadEvidence && (
            <Text style={styles.noActionsText}>No actions available for this trade status.</Text>
          )}
        </View>
      </ScrollView>

      {/* Dispute reason modal */}
      <Modal
        visible={disputeModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setDisputeModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <ScrollView
            style={styles.modalCard}
            contentContainerStyle={styles.modalContent}
            accessibilityViewIsModal
          >
            <Text style={styles.modalTitle} accessibilityRole="header">Initiate Dispute</Text>
            <Text style={styles.modalBody}>Describe the issue with this trade:</Text>
            <TextInput
              style={styles.textInput}
              multiline
              numberOfLines={4}
              accessibilityLabel="Dispute reason"
              placeholder="e.g. Goods arrived damaged, quantity mismatch…"
              value={disputeReason}
              onChangeText={setDisputeReason}
              textAlignVertical="top"
            />
            <View style={isLargeText ? styles.stacked : styles.modalActions}>
              <TouchableOpacity
                style={[styles.modalBtn, isLargeText && styles.noStretch, styles.cancelBtn]}
                accessibilityRole="button"
                accessibilityLabel="Cancel dispute"
                onPress={() => { setDisputeModalVisible(false); setDisputeReason(''); }}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  isLargeText && styles.noStretch,
                  styles.submitBtn,
                  actionsDisabled && styles.btnDisabled,
                ]}
                onPress={handleDisputeSubmit}
                disabled={actionsDisabled}
                accessibilityRole="button"
                accessibilityLabel="Submit dispute"
                accessibilityState={actionState}
              >
                {actionLoading ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.submitBtnText}>Submit</Text>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4f0' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e8e0',
  },
  headerButton: { minWidth: 60, minHeight: 44, justifyContent: 'center' },
  backText: { fontSize: 14, color: '#2d6a2d', fontWeight: '500' },
  shareText: { fontSize: 14, color: '#2d6a2d', fontWeight: '500' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#1a3a1a' },
  content: { padding: 16, gap: 16 },
  statusCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  tradeIdText: { fontSize: 12, color: '#555', fontFamily: 'monospace' },
  statusBadge: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 16 },
  statusText: { fontSize: 13, fontWeight: '700' },
  amountText: { fontSize: 28, fontWeight: '800', color: '#1a3a1a' },
  commodityText: { fontSize: 14, color: '#555', marginTop: 4 },
  deadlineCountdown: { fontSize: 18, fontWeight: '700', color: '#1a3a1a' },
  deadlineExpired: { fontSize: 18, fontWeight: '700', color: '#b91c1c' },
  deadlineDetails: { fontSize: 12, color: '#666' },
  bannerWrap: { paddingHorizontal: 0 },
  section: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    gap: 12,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  sectionTitle: { fontSize: 15, fontWeight: '700', color: '#1a3a1a', marginBottom: 4 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  infoLabel: { fontSize: 13, color: '#555', flex: 1 },
  infoRowStacked: { gap: 2 },
  infoLabelStacked: { fontSize: 13, color: '#555' },
  infoValueStacked: { fontSize: 13, color: '#1a3a1a' },
  stacked: { gap: 12, marginTop: 8 },
  noStretch: { flex: 0 },
  offlineText: { fontSize: 14, lineHeight: 20, color: '#92400E' },
  infoValue: { fontSize: 13, color: '#1a3a1a', flex: 2, textAlign: 'right' },
  mono: { fontFamily: 'monospace', fontSize: 11 },
  timelineRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  timelineDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: '#d0d8d0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  timelineDotInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#2d6a2d',
  },
  timelineDotActive: {
    backgroundColor: '#14B8A6',
  },
  timelineLabel: { fontSize: 13, color: '#555' },
  timelineLabelActive: { color: '#1a3a1a', fontWeight: '600' },
  actionBtn: {
    borderRadius: 10,
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: 14,
    alignItems: 'center',
  },
  depositBtn: { backgroundColor: '#2563EB' },
  confirmBtn: { backgroundColor: '#2d6a2d' },
  releaseBtn: { backgroundColor: '#0F766E' },
  disputeBtn: { backgroundColor: '#DC2626' },
  evidenceBtn: { backgroundColor: '#2563EB' },
  btnDisabled: { opacity: 0.6 },
  actionBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  noActionsText: { fontSize: 14, color: '#555', textAlign: 'center', paddingVertical: 8 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    flexGrow: 0,
    backgroundColor: '#fff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  modalContent: { padding: 24, gap: 12 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#1a3a1a' },
  modalBody: { fontSize: 14, color: '#555' },
  textInput: {
    borderWidth: 1,
    borderColor: '#d0d8d0',
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
    color: '#1a3a1a',
    minHeight: 100,
  },
  modalActions: { flexDirection: 'row', gap: 12 },
  modalBtn: { flex: 1, minHeight: 44, justifyContent: 'center', borderRadius: 10, paddingVertical: 14, alignItems: 'center' },
  cancelBtn: { backgroundColor: '#f0f4f0' },
  cancelBtnText: { color: '#555', fontSize: 15, fontWeight: '600' },
  submitBtn: { backgroundColor: '#DC2626' },
  submitBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  noteItem: { borderBottomWidth: 1, borderBottomColor: '#f0f4f0', paddingBottom: 8, gap: 2 },
  noteAuthor: { fontSize: 11, color: '#555', fontFamily: 'monospace' },
  noteContent: { fontSize: 13, color: '#1a3a1a' },
  noteDate: { fontSize: 11, color: '#555' },
  noteInputRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: 8 },
  noteInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#d0d8d0',
    borderRadius: 8,
    padding: 10,
    fontSize: 13,
    color: '#1a3a1a',
    minHeight: 60,
  },
  noteSubmitBtn: {
    backgroundColor: '#2d6a2d',
    borderRadius: 8,
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
});
