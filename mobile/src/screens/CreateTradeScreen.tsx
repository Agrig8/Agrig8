import { useState, useCallback, useRef, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StackScreenProps } from '@react-navigation/stack';
import type { RootStackParamList } from '../types/navigation';
import { useTradeStore } from '../stores/tradeStore';
import { usePendingTradeStore } from '../stores/pendingTradeStore';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { StrKey } from '@stellar/stellar-sdk';

import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
// Validation rules mirrored from frontend/src/app/trades/create/validation.ts
function validateStep1Fields(data: FormData): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!data.commodity) errors.commodity = 'Select a commodity';
  const qty = parseFloat(data.quantity);
  if (isNaN(qty) || qty <= 0) errors.quantity = 'Quantity must be greater than 0';
  if (!data.unit) errors.unit = 'Select a unit';
  const price = parseFloat(data.pricePerUnit);
  if (isNaN(price) || price <= 0) errors.pricePerUnit = 'Price must be greater than 0';
  const addr = data.sellerAddress.trim();
  if (!addr || !StrKey.isValidEd25519PublicKey(addr)) errors.sellerAddress = 'Invalid Stellar public key';
  return errors;
}

function validateStep2Fields(data: FormData): Record<string, string> {
  const errors: Record<string, string> = {};
  if (data.buyerRatio + data.sellerRatio !== 100) errors.sum = 'Loss ratios must sum to 100%';
  const days = parseInt(data.deliveryDays);
  if (isNaN(days) || days < 1 || days > 90) errors.deliveryDays = 'Delivery window must be between 1 and 90 days';
  return errors;
}

type Props = StackScreenProps<RootStackParamList, 'CreateTrade'>;

const COMMODITIES = ['Maize', 'Rice', 'Sorghum', 'Millet', 'Cassava', 'Yam', 'Groundnut', 'Soybean'];
const UNITS = ['kg', 'tonnes', 'bags (50kg)', 'bags (100kg)'];

interface FormData {
  commodity: string;
  quantity: string;
  unit: string;
  pricePerUnit: string;
  sellerAddress: string;
  buyerRatio: number;
  sellerRatio: number;
  deliveryDays: string;
}

const defaults: FormData = {
  commodity: '',
  quantity: '',
  unit: 'kg',
  pricePerUnit: '',
  sellerAddress: '',
  buyerRatio: 50,
  sellerRatio: 50,
  deliveryDays: '7',
};

function StepIndicator({ current, total }: { current: number; total: number }) {
  return (
    <View
      style={siStyles.container}
      accessible
      accessibilityLabel={`Step ${current + 1} of ${total}`}
    >
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={siStyles.row}>
          <View style={[siStyles.dot, i < current && siStyles.dotDone, i === current && siStyles.dotActive]}>
            {i < current ? (
              <Text style={siStyles.dotText}>✓</Text>
            ) : (
              <Text style={[siStyles.dotText, i === current && siStyles.dotTextActive]}>{i + 1}</Text>
            )}
          </View>
          {i < total - 1 && <View style={[siStyles.line, i < current && siStyles.lineDone]} />}
        </View>
      ))}
    </View>
  );
}

const siStyles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  row: { flexDirection: 'row', alignItems: 'center' },
  dot: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: '#e0e8e0',
    justifyContent: 'center', alignItems: 'center',
  },
  dotDone: { backgroundColor: '#2d6a2d' },
  dotActive: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#2d6a2d' },
  dotText: { fontSize: 12, fontWeight: '700', color: '#888' },
  dotTextActive: { color: '#2d6a2d' },
  line: { width: 40, height: 2, backgroundColor: '#e0e8e0', marginHorizontal: 4 },
  lineDone: { backgroundColor: '#2d6a2d' },
});

function FieldError({ msg }: { msg?: string }) {
  if (!msg) return null;
  return (
    <Text style={stepStyles.fieldError} accessibilityLiveRegion="polite">
      {msg}
    </Text>
  );
}

function Step1Details({
  data,
  update,
  onNext,
}: {
  data: FormData;
  update: (p: Partial<FormData>) => void;
  onNext: () => void;
}) {
  const { isLargeText } = useResponsiveLayout();
  const [touched, setTouched] = useState(false);
  const qty = parseFloat(data.quantity);
  const price = parseFloat(data.pricePerUnit);
  const totalValue = !isNaN(qty) && !isNaN(price) ? `NGN ${(qty * price).toLocaleString()}` : '—';
  const errors = touched ? validateStep1Fields(data) : {};
  const valid = Object.keys(validateStep1Fields(data)).length === 0;

  // Refs for focus-chain keyboard navigation (issue #69)
  const qtyRef = useRef<TextInput>(null);
  const priceRef = useRef<TextInput>(null);
  const sellerRef = useRef<TextInput>(null);

  const handleNext = () => {
    setTouched(true);
    if (valid) onNext();
  };

  return (
    <View style={stepStyles.container}>
      <Text style={styles.sectionTitle} accessibilityRole="header">Step 1: Details</Text>

      <View style={stepStyles.field}>
        <Text style={stepStyles.label}>Commodity</Text>
        <View
          style={stepStyles.optionsRow}
          accessibilityRole="radiogroup"
          accessibilityLabel="Commodity"
        >
          {COMMODITIES.map((c) => (
            <TouchableOpacity
              key={c}
              style={[stepStyles.chip, data.commodity === c && stepStyles.chipActive]}
              onPress={() => update({ commodity: c })}
              accessibilityRole="radio"
              accessibilityLabel={c}
              accessibilityState={{ checked: data.commodity === c }}
            >
              <Text style={[stepStyles.chipText, data.commodity === c && stepStyles.chipTextActive]}>{c}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <FieldError msg={errors.commodity} />
      </View>

      <View style={isLargeText ? stepStyles.stacked : stepStyles.row}>
        <View style={[stepStyles.field, !isLargeText && { flex: 2 }]}>
          <Text style={stepStyles.label}>Quantity</Text>
          <TextInput
            ref={qtyRef}
            accessibilityLabel="Quantity"
            style={[stepStyles.input, errors.quantity ? stepStyles.inputError : null]}
            keyboardType="numeric"
            returnKeyType="next"
            placeholder="e.g. 500"
            value={data.quantity}
            onChangeText={(v) => update({ quantity: v })}
            onSubmitEditing={() => priceRef.current?.focus()}
            blurOnSubmit={false}
          />
          <FieldError msg={errors.quantity} />
        </View>
        <View style={[stepStyles.field, !isLargeText && { flex: 1 }]}>
          <Text style={stepStyles.label}>Unit</Text>
          <View style={stepStyles.picker} accessibilityRole="radiogroup" accessibilityLabel="Unit">
            {UNITS.map((u) => (
              <TouchableOpacity
                key={u}
                style={[stepStyles.chipSmall, data.unit === u && stepStyles.chipActive]}
                onPress={() => update({ unit: u })}
                accessibilityRole="radio"
                accessibilityLabel={u}
                accessibilityState={{ checked: data.unit === u }}
              >
                <Text style={[stepStyles.chipTextSmall, data.unit === u && stepStyles.chipTextActive]}>{u}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </View>

      <View style={stepStyles.field}>
        <Text style={stepStyles.label}>Price per unit (NGN)</Text>
        <TextInput
          ref={priceRef}
          accessibilityLabel="Price per unit in NGN"
          style={[stepStyles.input, errors.pricePerUnit ? stepStyles.inputError : null]}
          keyboardType="numeric"
          returnKeyType="next"
          placeholder="e.g. 450"
          value={data.pricePerUnit}
          onChangeText={(v) => update({ pricePerUnit: v })}
          onSubmitEditing={() => sellerRef.current?.focus()}
          blurOnSubmit={false}
        />
        <FieldError msg={errors.pricePerUnit} />
      </View>

      <View style={stepStyles.totalRow}>
        <Text style={stepStyles.totalLabel}>Estimated Total</Text>
        <Text style={stepStyles.totalValue}>{totalValue}</Text>
      </View>

      <View style={stepStyles.field}>
        <Text style={stepStyles.label}>Seller Stellar Address</Text>
        <TextInput
          ref={sellerRef}
          accessibilityLabel="Seller Stellar address"
          style={[stepStyles.input, errors.sellerAddress ? stepStyles.inputError : null]}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="default"
          returnKeyType="done"
          placeholder="G..."
          value={data.sellerAddress}
          onChangeText={(v) => update({ sellerAddress: v })}
          onSubmitEditing={handleNext}
        />
        <FieldError msg={errors.sellerAddress} />
      </View>

      <TouchableOpacity
        style={stepStyles.btn}
        onPress={handleNext}
        accessibilityRole="button"
        accessibilityLabel="Continue"
      >
        <Text style={stepStyles.btnText}>Continue</Text>
      </TouchableOpacity>
    </View>
  );
}

function Step2Negotiation({
  data,
  update,
  onBack,
  onNext,
}: {
  data: FormData;
  update: (p: Partial<FormData>) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const [touched, setTouched] = useState(false);
  const errors = touched ? validateStep2Fields(data) : {};
  const deliveryRef = useRef<TextInput>(null);

  const handleNext = () => {
    setTouched(true);
    if (Object.keys(validateStep2Fields(data)).length === 0) onNext();
  };

  return (
    <View style={stepStyles.container}>
      <Text style={styles.sectionTitle} accessibilityRole="header">Step 2: Negotiation</Text>

      <View style={stepStyles.field}>
        <Text style={stepStyles.label}>Loss Ratio: Buyer {data.buyerRatio}% / Seller {data.sellerRatio}%</Text>
        <View style={stepStyles.ratioRow}>
          <TouchableOpacity
            style={stepStyles.ratioBtn}
            accessibilityRole="button"
            accessibilityLabel="Lower the buyer's share of losses by 10%"
            onPress={() => {
              if (data.buyerRatio > 0) {
                const newBuyer = Math.max(0, data.buyerRatio - 10);
                update({ buyerRatio: newBuyer, sellerRatio: 100 - newBuyer });
              }
            }}
          >
            <Text style={stepStyles.ratioBtnText}>−10%</Text>
          </TouchableOpacity>
          <Text
            style={stepStyles.ratioValue}
            accessibilityLabel={`Buyer ${data.buyerRatio}%, seller ${data.sellerRatio}%`}
            accessibilityLiveRegion="polite"
          >{data.buyerRatio} / {data.sellerRatio}</Text>
          <TouchableOpacity
            style={stepStyles.ratioBtn}
            accessibilityRole="button"
            accessibilityLabel="Raise the buyer's share of losses by 10%"
            onPress={() => {
              if (data.buyerRatio < 100) {
                const newBuyer = Math.min(100, data.buyerRatio + 10);
                update({ buyerRatio: newBuyer, sellerRatio: 100 - newBuyer });
              }
            }}
          >
            <Text style={stepStyles.ratioBtnText}>+10%</Text>
          </TouchableOpacity>
        </View>
        <FieldError msg={errors.sum} />
      </View>

      <View style={stepStyles.field}>
        <Text style={stepStyles.label}>Delivery Window (days, 1–90)</Text>
        <TextInput
          ref={deliveryRef}
          accessibilityLabel="Delivery window in days, 1 to 90"
          style={[stepStyles.input, errors.deliveryDays ? stepStyles.inputError : null]}
          keyboardType="numeric"
          returnKeyType="done"
          placeholder="7"
          value={data.deliveryDays}
          onChangeText={(v) => update({ deliveryDays: v })}
          onSubmitEditing={handleNext}
        />
        <FieldError msg={errors.deliveryDays} />
      </View>

      <View style={stepStyles.noteCard}>
        <Text style={stepStyles.noteText}>
          Funds will be locked as cNGN. The 1% platform fee is deducted on settlement.
        </Text>
      </View>

      <View style={stepStyles.btnRow}>
        <TouchableOpacity
          style={stepStyles.btnSecondary}
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="Back to details"
        >
          <Text style={stepStyles.btnSecondaryText}>Back</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={stepStyles.btn}
          onPress={handleNext}
          accessibilityRole="button"
          accessibilityLabel="Review"
        >
          <Text style={stepStyles.btnText}>Review</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function Step3Review({
  data,
  onBack,
  onSubmit,
  submitting,
}: {
  data: FormData;
  onBack: () => void;
  onSubmit: () => void;
  submitting: boolean;
}) {
  const qty = parseFloat(data.quantity);
  const price = parseFloat(data.pricePerUnit);
  const total = !isNaN(qty) && !isNaN(price) ? (qty * price).toLocaleString() : '—';

  return (
    <View style={stepStyles.container}>
      <Text style={styles.sectionTitle} accessibilityRole="header">Step 3: Review & Submit</Text>

      <View style={stepStyles.reviewCard}>
        <ReviewRow label="Commodity" value={data.commodity} />
        <ReviewRow label="Quantity" value={`${data.quantity} ${data.unit}`} />
        <ReviewRow label="Total Value" value={`NGN ${total}`} />
        <ReviewRow label="Seller" value={data.sellerAddress} mono />
        <ReviewRow label="Loss Ratio" value={`Buyer ${data.buyerRatio}% / Seller ${data.sellerRatio}%`} />
        <ReviewRow label="Delivery" value={`${data.deliveryDays} days`} />
      </View>

      <View style={stepStyles.noteCard}>
        <Text style={stepStyles.noteText}>
          By submitting, you authorize a Stellar transaction to create an escrow trade.
        </Text>
      </View>

      <View style={stepStyles.btnRow}>
        <TouchableOpacity
          style={stepStyles.btnSecondary}
          onPress={onBack}
          disabled={submitting}
          accessibilityRole="button"
          accessibilityLabel="Back to negotiation"
          accessibilityState={{ disabled: submitting }}
        >
          <Text style={stepStyles.btnSecondaryText}>Back</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[stepStyles.btn, stepStyles.btnSubmit, submitting && stepStyles.btnDisabled]}
          onPress={onSubmit}
          disabled={submitting}
          accessibilityRole="button"
          accessibilityLabel="Create trade"
          accessibilityState={{ disabled: submitting, busy: submitting }}
        >
          {submitting ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={stepStyles.btnText}>Create Trade</Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

function ReviewRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={stepStyles.reviewRow}>
      <Text style={stepStyles.reviewLabel}>{label}</Text>
      <Text style={[stepStyles.reviewValue, mono && stepStyles.mono]}>{value}</Text>
    </View>
  );
}

const DRAFT_KEY = 'create_trade_draft_v1';

/** Non-sensitive fields that survive an app restart (issue #70). */
const DRAFT_SAFE_FIELDS: (keyof FormData)[] = [
  'commodity',
  'quantity',
  'unit',
  'buyerRatio',
  'sellerRatio',
  'deliveryDays',
];

async function saveDraft(data: FormData): Promise<void> {
  try {
    const draft: Partial<FormData> = {};
    for (const k of DRAFT_SAFE_FIELDS) (draft as Record<string, unknown>)[k] = data[k];
    await SecureStore.setItemAsync(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // ignore storage errors — draft is best-effort
  }
}

async function loadDraft(): Promise<Partial<FormData> | null> {
  try {
    const raw = await SecureStore.getItemAsync(DRAFT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<FormData>;
  } catch {
    return null;
  }
}

async function clearDraft(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(DRAFT_KEY);
  } catch {
    // ignore
  }
}

export default function CreateTradeScreen({ navigation }: Props) {
  const { contentStyle } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState(0);
  const [data, setData] = useState<FormData>(defaults);
  const [submitting, setSubmitting] = useState(false);
  const { createTrade } = useTradeStore();
  const queueTrade = usePendingTradeStore((s) => s.queue);
  const { isOffline } = useNetworkStatus();

  // Load saved draft on first mount (issue #70)
  useEffect(() => {
    loadDraft().then((draft) => {
      if (draft) setData((prev) => ({ ...prev, ...draft }));
    });
  }, []);

  const update = useCallback((partial: Partial<FormData>) => {
    setData((prev) => {
      const next = { ...prev, ...partial };
      // sellerAddress is excluded from DRAFT_SAFE_FIELDS — it is PII
      saveDraft(next);
      return next;
    });
  }, []);

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      const qty = parseFloat(data.quantity);
      const price = parseFloat(data.pricePerUnit);
      const amountCngn = !isNaN(qty) && !isNaN(price) ? String(qty * price) : '0';

      const payload = {
        sellerAddress: data.sellerAddress,
        amountUsdc: amountCngn,
        buyerLossBps: data.buyerRatio * 100,
        sellerLossBps: data.sellerRatio * 100,
        commodity: data.commodity,
        quantity: data.quantity,
        unit: data.unit,
      };

      // Offline: queue the creation and let the trade list sync it once
      // connectivity returns (issue #268).
      if (isOffline) {
        await queueTrade(payload);
        await clearDraft();
        Alert.alert(
          'Saved Offline',
          "You're offline. This trade has been saved and will be created automatically when you reconnect."
        );
        navigation.goBack();
        return;
      }

      const result = await createTrade(payload);

      if (result) {
        await clearDraft();
        Alert.alert('Trade Created', `Trade ${result.tradeId} has been created. Sign the transaction with your wallet to deposit funds.`);
        navigation.replace('TradeDetail', { tradeId: result.tradeId });
      } else {
        Alert.alert('Error', 'Failed to create trade. Please try again.');
      }
    } catch (err) {
      Alert.alert('Error', (err as Error)?.message ?? 'Failed to create trade');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => {
            if (step > 0) setStep(step - 1);
            else navigation.goBack();
          }}
        >
          <Text style={styles.backBtnText}>← Back</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle} accessibilityRole="header">Create Trade</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView contentContainerStyle={[styles.content, contentStyle]}>
        <StepIndicator current={step} total={3} />

        {isOffline && (
          <View
            style={styles.offlineBanner}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Text style={styles.offlineBannerText}>
              📶 You're offline — this trade will be queued and submitted when you reconnect.
            </Text>
          </View>
        )}

        {step === 0 && (
          <Step1Details data={data} update={update} onNext={() => setStep(1)} />
        )}
        {step === 1 && (
          <Step2Negotiation data={data} update={update} onBack={() => setStep(0)} onNext={() => setStep(2)} />
        )}
        {step === 2 && (
          <Step3Review data={data} onBack={() => setStep(1)} onSubmit={handleSubmit} submitting={submitting} />
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4f0' },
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
  backBtn: { minWidth: 60, minHeight: 44, justifyContent: 'center' },
  backBtnText: { fontSize: 14, color: '#2d6a2d', fontWeight: '500' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#1a3a1a' },
  content: { padding: 16, gap: 8 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: '#1a3a1a', marginBottom: 12 },
  offlineBanner: {
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: 8,
    padding: 12,
    marginBottom: 4,
  },
  offlineBannerText: { fontSize: 13, color: '#92400E', lineHeight: 18 },
});

const stepStyles = StyleSheet.create({
  container: { gap: 16 },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '600', color: '#333' },
  input: {
    borderWidth: 1,
    borderColor: '#d0d8d0',
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
    color: '#1a3a1a',
    backgroundColor: '#fff',
  },
  row: { flexDirection: 'row', gap: 12 },
  stacked: { gap: 16 },
  optionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#d0d8d0',
  },
  chipActive: { backgroundColor: '#2d6a2d', borderColor: '#2d6a2d' },
  chipText: { fontSize: 13, color: '#555' },
  chipTextActive: { color: '#fff', fontWeight: '600' },
  chipSmall: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#d0d8d0',
  },
  chipTextSmall: { fontSize: 11, color: '#555' },
  picker: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  fieldError: { fontSize: 12, color: '#c0392b', marginTop: 2 },
  inputError: { borderColor: '#c0392b' },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#f0f8f0',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#d0e8d0',
  },
  totalLabel: { fontSize: 14, color: '#555' },
  totalValue: { fontSize: 14, fontWeight: '700', color: '#2d6a2d' },
  ratioRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  ratioBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#e0e8e0',
    borderRadius: 8,
  },
  ratioBtnText: { fontSize: 14, fontWeight: '600', color: '#333' },
  ratioValue: { fontSize: 20, fontWeight: '700', color: '#1a3a1a' },
  noteCard: {
    backgroundColor: '#f0f8f0',
    padding: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#d0e8d0',
  },
  noteText: { fontSize: 13, color: '#4a6a4a', lineHeight: 20 },
  btnRow: { flexDirection: 'row', gap: 12, marginTop: 8 },
  btn: {
    flex: 1,
    backgroundColor: '#2d6a2d',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
  },
  btnSecondary: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: '#e0e8e0',
  },
  btnSecondaryText: { fontSize: 15, fontWeight: '600', color: '#555' },
  btnSubmit: { backgroundColor: '#2d6a2d' },
  btnDisabled: { opacity: 0.6 },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  reviewCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    gap: 0,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  reviewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  reviewLabel: { fontSize: 13, color: '#555', flex: 1 },
  reviewValue: { fontSize: 13, color: '#1a3a1a', flex: 1.5, textAlign: 'right', fontWeight: '500' },
  mono: { fontFamily: 'monospace', fontSize: 11 },
});
