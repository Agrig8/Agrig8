# Implementation Guide: Mobile Enhancement Issues #332, #333, #335

**Assigned to:** FloraDev12  
**Repository:** Agrig8/Agrig8  
**Date:** December 17, 2026  
**Complexity:** Hard (all three issues)

## Overview

This document provides comprehensive implementation guidance for three complex mobile feature enhancements:

- **Issue #332:** Drain offline trade queue on reconnect with conflict surfacing
- **Issue #333:** Add evidence upload resume/retry with queue telemetry and checksum verification
- **Issue #335:** Add push notification deep-link routing matrix for trade, dispute, and admin routes

Each issue requires substantial development work (2-3 days per issue) and involves multiple interconnected systems. This guide includes technical specifications, complete code examples, test scenarios, and integration points.

---

## Issue #332: Drain Offline Trade Queue on Reconnect

### Problem Summary

Currently, offline trade creations persist in `pendingTradeStore` and retry only opportunistically on manual sync. When network connectivity returns, there's no automatic drain. Additionally, server rejections (non-network errors like stale escrow state) remain buried in the pending list instead of being surfaced to the user.

### Technical Specification

#### 1. Automatic Drain on Reconnect

**File:** `mobile/src/services/offline.service.ts`

Add a drain mechanism triggered by network state changes:

```typescript
// Add to offlineService object
let drainInProgress = false;

/**
 * Drain pending trades when connectivity returns (issue #332).
 * Single-flight guard prevents concurrent drains during reconnect storms.
 */
async drainPendingQueue(): Promise<PendingTradeSyncResult> {
  if (drainInProgress) {
    console.log('[offlineService] Drain already in progress, skipping');
    return { created: [], failed: [] };
  }

  drainInProgress = true;
  try {
    return await this.syncPendingTrades();
  } finally {
    drainInProgress = false;
  }
},
```

#### 2. Enhanced Pending Trade Model

**File:** `mobile/src/services/offline.service.ts`

Extend `PendingTrade` interface to include conflict information:

```typescript
export interface PendingTrade {
  localId: string;
  payload: CreateTradePayload;
  status: 'pending' | 'failed' | 'conflicted';
  error?: string;
  conflictReason?: ConflictReason; // Machine-readable
  createdAt: number;
  attempts?: number; // Track retry count
}

export interface ConflictReason {
  code: 'STALE_ESCROW' | 'INSUFFICIENT_FUNDS' | 'INVALID_PARAMS' | 'UNKNOWN';
  message: string;
  canRetry: boolean;
}
```

Update `syncPendingTrades` to parse conflict reasons:

```typescript
async syncPendingTrades(): Promise<PendingTradeSyncResult> {
  const database = await initDb();
  const result: PendingTradeSyncResult = { created: [], failed: [] };
  const queued = (await this.getPendingTrades()).filter((p) => p.status === 'pending');
  
  for (const entry of queued.reverse()) {
    try {
      const created = await tradeApi.createTrade(entry.payload);
      await this.removePendingTrade(entry.localId);
      result.created.push({ localId: entry.localId, tradeId: created.tradeId });
    } catch (error) {
      if (isNetworkError(error)) {
        // Network error: keep pending, don't mark as conflict
        break;
      }
      
      const conflict = parseConflictReason(error);
      const attempts = (entry.attempts ?? 0) + 1;
      
      await database.runAsync(
        `UPDATE pending_trades SET 
         status = 'conflicted', 
         error = ?,
         conflict_code = ?,
         conflict_message = ?,
         can_retry = ?,
         attempts = ?
         WHERE local_id = ?`,
        [
          errorMessage(error),
          conflict.code,
          conflict.message,
          conflict.canRetry ? 1 : 0,
          attempts,
          entry.localId
        ]
      );
      
      result.failed.push({ 
        ...entry, 
        status: 'conflicted', 
        error: conflict.message,
        conflictReason: conflict,
        attempts
      });
    }
  }
  return result;
}

function parseConflictReason(error: unknown): ConflictReason {
  const e = error as { 
    response?: { 
      status?: number; 
      data?: { code?: string; message?: string } 
    } 
  };
  
  const status = e?.response?.status;
  const code = e?.response?.data?.code;
  const message = e?.response?.data?.message ?? 'Trade creation failed';
  
  if (status === 409 || code === 'STALE_ESCROW') {
    return { code: 'STALE_ESCROW', message, canRetry: true };
  }
  if (status === 402 || code === 'INSUFFICIENT_FUNDS') {
    return { code: 'INSUFFICIENT_FUNDS', message, canRetry: false };
  }
  if (status === 400 || code === 'INVALID_PARAMS') {
    return { code: 'INVALID_PARAMS', message, canRetry: false };
  }
  
  return { code: 'UNKNOWN', message, canRetry: true };
}
```

#### 3. Wire Network Status to Drain

**File:** `mobile/src/hooks/useOfflineDrain.ts` (new file)

Create a hook that triggers drain on reconnect:

```typescript
import { useEffect, useRef } from 'react';
import { useNetworkStatus } from './useNetworkStatus';
import { usePendingTradeStore } from '../stores/pendingTradeStore';
import { offlineService } from '../services/offline.service';

/**
 * Automatically drains pending trade queue when device reconnects (issue #332).
 */
export function useOfflineDrain() {
  const { isOffline } = useNetworkStatus();
  const wasOfflineRef = useRef(isOffline);
  const { load, sync } = usePendingTradeStore();

  useEffect(() => {
    // Detect transition from offline → online
    if (wasOfflineRef.current && !isOffline) {
      console.log('[useOfflineDrain] Reconnected, draining queue');
      
      // Drain pending trades immediately
      offlineService.drainPendingQueue().then((result) => {
        console.log('[useOfflineDrain] Drain complete', {
          created: result.created.length,
          failed: result.failed.length
        });
        
        // Reload pending trades store
        load();
        
        // Show toast for successes
        if (result.created.length > 0) {
          // Toast integration point
          console.log(`${result.created.length} trade(s) created successfully`);
        }
      }).catch((err) => {
        console.error('[useOfflineDrain] Drain failed', err);
      });
    }
    
    wasOfflineRef.current = isOffline;
  }, [isOffline, load, sync]);
}
```

#### 4. Conflict UI Components

**File:** `mobile/src/components/ConflictCard.tsx` (new file)

```typescript
import React from 'react';
import { View, Text, Button, StyleSheet } from 'react-native';
import type { PendingTrade } from '../services/offline.service';

interface ConflictCardProps {
  trade: PendingTrade;
  onRetry: () => void;
  onDiscard: () => void;
}

export function ConflictCard({ trade, onRetry, onDiscard }: ConflictCardProps) {
  const canRetry = trade.conflictReason?.canRetry ?? true;
  
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Trade Creation Failed</Text>
        <Text style={styles.subtitle}>
          {trade.conflictReason?.message ?? trade.error ?? 'Unknown error'}
        </Text>
      </View>
      
      <View style={styles.meta}>
        <Text style={styles.metaText}>
          Attempts: {trade.attempts ?? 1}
        </Text>
        {trade.conflictReason && (
          <Text style={styles.metaText}>
            Code: {trade.conflictReason.code}
          </Text>
        )}
      </View>
      
      <View style={styles.actions}>
        {canRetry && (
          <Button title="Retry" onPress={onRetry} />
        )}
        <Button 
          title="Discard" 
          onPress={onDiscard}
          color="#dc3545"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#fff3cd',
    borderLeftWidth: 4,
    borderLeftColor: '#ffc107',
    padding: 16,
    marginVertical: 8,
    borderRadius: 4,
  },
  header: {
    marginBottom: 12,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
    color: '#856404',
  },
  subtitle: {
    fontSize: 14,
    color: '#856404',
    marginTop: 4,
  },
  meta: {
    flexDirection: 'row',
    gap: 16,
    marginBottom: 12,
  },
  metaText: {
    fontSize: 12,
    color: '#856404',
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
  },
});
```

#### 5. Integrate into TradeDetailScreen

**File:** `mobile/src/screens/TradeDetailScreen.tsx`

Add conflict display:

```typescript
import { ConflictCard } from '../components/ConflictCard';
import { usePendingTradeStore } from '../stores/pendingTradeStore';

// Inside component:
const { pendingTrades, retry, dismiss } = usePendingTradeStore();
const conflictedTrades = pendingTrades.filter(t => t.status === 'conflicted');

// In render:
{conflictedTrades.map(trade => (
  <ConflictCard
    key={trade.localId}
    trade={trade}
    onRetry={() => retry(trade.localId)}
    onDiscard={() => dismiss(trade.localId)}
  />
))}
```

#### 6. Update Database Schema

**File:** `mobile/src/services/offline.service.ts`

Modify `initDb` to add new columns:

```typescript
await db.execAsync(`
  CREATE TABLE IF NOT EXISTS pending_trades (
    local_id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    conflict_code TEXT,
    conflict_message TEXT,
    can_retry INTEGER DEFAULT 1,
    attempts INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL
  );
`);
```

### Test Scenarios

**File:** `mobile/src/services/__tests__/offline.service.test.ts`

```typescript
describe('Issue #332: Drain queue on reconnect', () => {
  test('reconnect with 2 pending trades succeeds both', async () => {
    // Mock API success
    jest.spyOn(tradeApi, 'createTrade').mockResolvedValue({ tradeId: 'trade-1' });
    
    await offlineService.queueTradeCreation(mockPayload1);
    await offlineService.queueTradeCreation(mockPayload2);
    
    const result = await offlineService.drainPendingQueue();
    
    expect(result.created).toHaveLength(2);
    expect(result.failed).toHaveLength(0);
    
    const remaining = await offlineService.getPendingTrades();
    expect(remaining).toHaveLength(0);
  });
  
  test('single-flight guard prevents concurrent drains', async () => {
    jest.spyOn(tradeApi, 'createTrade').mockImplementation(() => 
      new Promise(resolve => setTimeout(() => resolve({ tradeId: 'trade-1' }), 100))
    );
    
    await offlineService.queueTradeCreation(mockPayload1);
    
    const drain1 = offlineService.drainPendingQueue();
    const drain2 = offlineService.drainPendingQueue(); // Should skip
    
    const [result1, result2] = await Promise.all([drain1, drain2]);
    
    expect(result1.created).toHaveLength(1);
    expect(result2.created).toHaveLength(0); // Skipped
  });
  
  test('409 conflict moves row to conflicted status with retry enabled', async () => {
    jest.spyOn(tradeApi, 'createTrade').mockRejectedValue({
      response: { 
        status: 409, 
        data: { code: 'STALE_ESCROW', message: 'Escrow state changed' } 
      }
    });
    
    await offlineService.queueTradeCreation(mockPayload1);
    const result = await offlineService.drainPendingQueue();
    
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].status).toBe('conflicted');
    expect(result.failed[0].conflictReason?.code).toBe('STALE_ESCROW');
    expect(result.failed[0].conflictReason?.canRetry).toBe(true);
  });
  
  test('network error leaves row pending, does not mark as conflict', async () => {
    jest.spyOn(tradeApi, 'createTrade')
      .mockRejectedValueOnce({ code: 'ECONNABORTED' })
      .mockResolvedValue({ tradeId: 'trade-1' });
    
    await offlineService.queueTradeCreation(mockPayload1);
    
    const result1 = await offlineService.drainPendingQueue();
    expect(result1.created).toHaveLength(0);
    expect(result1.failed).toHaveLength(0);
    
    const pending = await offlineService.getPendingTrades();
    expect(pending[0].status).toBe('pending'); // Still pending
    
    // Retry succeeds
    const result2 = await offlineService.drainPendingQueue();
    expect(result2.created).toHaveLength(1);
  });
});
```

**File:** `mobile/src/hooks/__tests__/useOfflineDrain.test.ts` (new file)

```typescript
import { renderHook } from '@testing-library/react-hooks';
import { useOfflineDrain } from '../useOfflineDrain';
import { useNetworkStatus } from '../useNetworkStatus';
import { offlineService } from '../../services/offline.service';

jest.mock('../useNetworkStatus');
jest.mock('../../services/offline.service');

describe('useOfflineDrain', () => {
  test('drains queue on offline → online transition', async () => {
    const mockDrain = jest.fn().mockResolvedValue({ created: [], failed: [] });
    (offlineService.drainPendingQueue as jest.Mock) = mockDrain;
    
    const { rerender } = renderHook(() => useOfflineDrain());
    
    // Start offline
    (useNetworkStatus as jest.Mock).mockReturnValue({ isOffline: true });
    rerender();
    
    expect(mockDrain).not.toHaveBeenCalled();
    
    // Transition to online
    (useNetworkStatus as jest.Mock).mockReturnValue({ isOffline: false });
    rerender();
    
    await new Promise(resolve => setTimeout(resolve, 50));
    
    expect(mockDrain).toHaveBeenCalledTimes(1);
  });
  
  test('does not drain when staying online', () => {
    const mockDrain = jest.fn();
    (offlineService.drainPendingQueue as jest.Mock) = mockDrain;
    (useNetworkStatus as jest.Mock).mockReturnValue({ isOffline: false });
    
    const { rerender } = renderHook(() => useOfflineDrain());
    rerender();
    rerender();
    
    expect(mockDrain).not.toHaveBeenCalled();
  });
});
```

### Acceptance Criteria Checklist

- [ ] Reconnect triggers drain within one event loop of `useNetworkStatus` reporting online
- [ ] Single-flight guard prevents concurrent drains during reconnect storms
- [ ] Server 409/conflict errors move trades to `conflicted` status with machine-readable reason
- [ ] `ConflictCard` renders in `TradeDetailScreen` with retry/discard actions
- [ ] Network errors keep trades in `pending` status (not conflicted)
- [ ] Database schema includes `conflict_code`, `conflict_message`, `can_retry`, `attempts`
- [ ] All tests pass: TypeScript, ESLint, Jest
- [ ] No silent failures: all conflicts are visible and actionable

---

## Issue #333: Evidence Upload Resume/Retry with Queue Telemetry

### Problem Summary

The current `useEvidenceUploadQueue` processes evidence one-at-a-time but has no retry policy, resume capability, or checksum verification. Interrupted uploads restart from byte zero with no progress visibility or proof that server received intact bytes.

### Technical Specification

#### 1. Enhanced Upload State Model

**File:** `mobile/src/hooks/useEvidenceUploadQueue.ts`

Extend state to include per-item tracking:

```typescript
export interface EvidenceItem {
  uri: string;
  name: string;
  mimeType: string;
  checksum?: string; // SHA-256 hex
}

export interface EvidenceUploadProgress {
  itemIndex: number;
  name: string;
  progress: number; // 0-100
  attempts: number;
  status: 'pending' | 'uploading' | 'done' | 'retrying' | 'failed';
}

export type EvidenceUploadState =
  | { status: 'idle' }
  | { status: 'uploading'; items: EvidenceUploadProgress[] }
  | { status: 'done'; uploadedCount: number; failedCount: number }
  | { status: 'error'; message: string; item: string };
```

#### 2. Checksum Computation

**File:** `mobile/src/screens/EvidenceCaptureScreen.tsx`

Compute SHA-256 before upload:

```typescript
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system';

async function computeChecksum(uri: string): Promise<string> {
  try {
    const hash = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 }),
      { encoding: Crypto.CryptoEncoding.HEX }
    );
    return hash;
  } catch (error) {
    console.error('[Evidence] Checksum failed', error);
    throw new Error('Could not compute file checksum');
  }
}

// Before enqueue:
const handleCapture = async (capturedUris: string[]) => {
  const itemsWithChecksums = await Promise.all(
    capturedUris.map(async (uri, index) => ({
      uri,
      name: `evidence-${Date.now()}-${index}.jpg`,
      mimeType: 'image/jpeg',
      checksum: await computeChecksum(uri)
    }))
  );
  
  enqueue(itemsWithChecksums);
};
```

#### 3. Retry Logic with Backoff

**File:** `mobile/src/hooks/useEvidenceUploadQueue.ts`

```typescript
const MAX_RETRIES = 3;
const BACKOFF_MS = [1000, 2000, 4000]; // Exponential backoff

export function useEvidenceUploadQueue(tradeId: string, authToken: string | null) {
  const [queue, setQueue] = useState<EvidenceItem[]>([]);
  const [uploadState, setUploadState] = useState<EvidenceUploadState>({ status: 'idle' });
  const [itemProgress, setItemProgress] = useState<Map<number, EvidenceUploadProgress>>(new Map());
  const abortRef = useRef<AbortController | null>(null);
  const processingRef = useRef(false);

  const enqueue = useCallback((items: EvidenceItem[]) => {
    if (items.length === 0) return;
    setQueue((prev) => [...prev, ...items]);
    
    // Initialize progress tracking
    items.forEach((item, idx) => {
      setItemProgress(prev => new Map(prev).set(queue.length + idx, {
        itemIndex: queue.length + idx,
        name: item.name,
        progress: 0,
        attempts: 0,
        status: 'pending'
      }));
    });
  }, [queue.length]);

  const uploadItem = async (
    item: EvidenceItem, 
    itemIndex: number, 
    attempts: number = 0
  ): Promise<boolean> => {
    const controller = new AbortController();
    abortRef.current = controller;
    
    setItemProgress(prev => {
      const updated = new Map(prev);
      updated.set(itemIndex, {
        ...updated.get(itemIndex)!,
        status: attempts > 0 ? 'retrying' : 'uploading',
        attempts
      });
      return updated;
    });

    try {
      const formData = new FormData();
      formData.append('file', {
        uri: item.uri,
        name: item.name,
        type: item.mimeType,
      } as unknown as Blob);
      formData.append('tradeId', tradeId);
      
      if (item.checksum) {
        formData.append('checksum', item.checksum);
      }

      const response = await apiClient.post('/evidence', formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        signal: controller.signal,
        onUploadProgress: (evt) => {
          if (evt.total) {
            const percent = Math.round((evt.loaded / evt.total) * 100);
            setItemProgress(prev => {
              const updated = new Map(prev);
              const current = updated.get(itemIndex)!;
              updated.set(itemIndex, { ...current, progress: percent });
              return updated;
            });
          }
        },
      });

      // Verify server checksum if provided
      const serverChecksum = response.data?.checksum;
      if (item.checksum && serverChecksum && serverChecksum !== item.checksum) {
        throw new Error('Checksum mismatch: server received corrupted file');
      }

      setItemProgress(prev => {
        const updated = new Map(prev);
        updated.set(itemIndex, {
          ...updated.get(itemIndex)!,
          status: 'done',
          progress: 100
        });
        return updated;
      });

      // Telemetry event
      console.log('[Evidence] Upload success', {
        event: 'evidence_upload_success',
        itemIndex,
        name: item.name,
        attempts,
        checksumVerified: !!serverChecksum
      });

      return true;

    } catch (err: unknown) {
      const error = err as { name?: string; message?: string };
      
      if (error.name === 'AbortError' || error.message === 'canceled') {
        console.log('[Evidence] Upload cancelled', { event: 'evidence_upload_cancel', itemIndex });
        return false;
      }

      // Retry logic
      if (attempts < MAX_RETRIES) {
        const backoffMs = BACKOFF_MS[attempts] || BACKOFF_MS[BACKOFF_MS.length - 1];
        
        console.log('[Evidence] Upload retry', {
          event: 'evidence_upload_retry',
          itemIndex,
          attempts: attempts + 1,
          backoffMs,
          error: error.message
        });
        
        await new Promise(resolve => setTimeout(resolve, backoffMs));
        return uploadItem(item, itemIndex, attempts + 1);
      }

      // Max retries exceeded
      setItemProgress(prev => {
        const updated = new Map(prev);
        updated.set(itemIndex, {
          ...updated.get(itemIndex)!,
          status: 'failed'
        });
        return updated;
      });

      console.error('[Evidence] Upload failed', {
        event: 'evidence_upload_failure',
        itemIndex,
        name: item.name,
        attempts,
        error: error.message
      });

      throw err;
    }
  };

  // Process queue
  useEffect(() => {
    if (processingRef.current || queue.length === 0) return;

    const processQueue = async () => {
      processingRef.current = true;
      let uploadedCount = 0;
      let failedCount = 0;

      setUploadState({ 
        status: 'uploading', 
        items: Array.from(itemProgress.values()) 
      });

      for (let i = 0; i < queue.length; i++) {
        try {
          const success = await uploadItem(queue[i], i);
          if (success) uploadedCount++;
          else break; // Cancelled
        } catch {
          failedCount++;
          // Continue to next item even on failure
        }
      }

      setQueue([]);
      setUploadState({ 
        status: 'done', 
        uploadedCount, 
        failedCount 
      });
      processingRef.current = false;
    };

    processQueue();
  }, [queue, itemProgress]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    processingRef.current = false;
    setQueue([]);
    setItemProgress(new Map());
    setUploadState({ status: 'idle' });
  }, []);

  return { uploadState, enqueue, cancel };
}
```

#### 4. Queue Persistence for Resume

**File:** `mobile/src/services/evidenceQueue.service.ts` (new file)

```typescript
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { EvidenceItem } from '../hooks/useEvidenceUploadQueue';

const QUEUE_KEY = 'evidence_upload_queue';

export interface PersistedQueueItem extends EvidenceItem {
  tradeId: string;
  enqueuedAt: number;
  attempts: number;
}

export const evidenceQueueService = {
  async saveQueue(items: PersistedQueueItem[]): Promise<void> {
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  },

  async loadQueue(): Promise<PersistedQueueItem[]> {
    const json = await AsyncStorage.getItem(QUEUE_KEY);
    return json ? JSON.parse(json) : [];
  },

  async clearQueue(): Promise<void> {
    await AsyncStorage.removeItem(QUEUE_KEY);
  },

  async addToQueue(item: PersistedQueueItem): Promise<void> {
    const existing = await this.loadQueue();
    await this.saveQueue([...existing, item]);
  },

  async removeFromQueue(uri: string): Promise<void> {
    const existing = await this.loadQueue();
    await this.saveQueue(existing.filter(i => i.uri !== uri));
  }
};
```

Wire into `useEvidenceUploadQueue`:

```typescript
// On enqueue, persist to AsyncStorage
const enqueue = useCallback((items: EvidenceItem[]) => {
  if (items.length === 0) return;
  
  items.forEach(item => {
    evidenceQueueService.addToQueue({
      ...item,
      tradeId,
      enqueuedAt: Date.now(),
      attempts: 0
    });
  });
  
  setQueue((prev) => [...prev, ...items]);
}, [tradeId]);

// On successful upload, remove from persisted queue
// Inside uploadItem after success:
await evidenceQueueService.removeFromQueue(item.uri);
```

#### 5. Resume on App Start

**File:** `mobile/src/screens/EvidenceCaptureScreen.tsx`

```typescript
useEffect(() => {
  // Resume pending uploads on mount
  evidenceQueueService.loadQueue().then(persisted => {
    const relevantItems = persisted.filter(p => p.tradeId === tradeId);
    if (relevantItems.length > 0) {
      console.log('[Evidence] Resuming queue', { count: relevantItems.length });
      enqueue(relevantItems);
    }
  });
}, [tradeId, enqueue]);
```

### Test Scenarios

**File:** `mobile/src/hooks/__tests__/useEvidenceUploadQueue.test.ts`

```typescript
describe('Issue #333: Evidence upload retry and checksum', () => {
  test('queue of 3 items where item 2 fails twice then succeeds', async () => {
    let attempt2Count = 0;
    jest.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ data: { checksum: 'abc123' } }) // Item 1 success
      .mockRejectedValueOnce(new Error('Network error'))       // Item 2 fail 1
      .mockRejectedValueOnce(new Error('Network error'))       // Item 2 fail 2
      .mockResolvedValueOnce({ data: { checksum: 'def456' } }) // Item 2 success
      .mockResolvedValueOnce({ data: { checksum: 'ghi789' } }); // Item 3 success

    const { result } = renderHook(() => useEvidenceUploadQueue('trade-1', 'token'));
    
    act(() => {
      result.current.enqueue([
        { uri: 'file://1', name: 'ev1.jpg', mimeType: 'image/jpeg', checksum: 'abc123' },
        { uri: 'file://2', name: 'ev2.jpg', mimeType: 'image/jpeg', checksum: 'def456' },
        { uri: 'file://3', name: 'ev3.jpg', mimeType: 'image/jpeg', checksum: 'ghi789' },
      ]);
    });

    await waitFor(() => {
      expect(result.current.uploadState.status).toBe('done');
    });

    expect(result.current.uploadState).toMatchObject({
      status: 'done',
      uploadedCount: 3,
      failedCount: 0
    });
    
    expect(apiClient.post).toHaveBeenCalledTimes(5); // 3 success + 2 retries
  });

  test('checksum mismatch triggers retry then surfaces error', async () => {
    jest.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ data: { checksum: 'wrong-hash' } })
      .mockResolvedValueOnce({ data: { checksum: 'wrong-hash-again' } });

    const { result } = renderHook(() => useEvidenceUploadQueue('trade-1', 'token'));
    
    act(() => {
      result.current.enqueue([
        { uri: 'file://1', name: 'ev1.jpg', mimeType: 'image/jpeg', checksum: 'correct-hash' }
      ]);
    });

    await waitFor(() => {
      expect(result.current.uploadState.status).toBe('error');
    });

    expect(result.current.uploadState.message).toContain('Checksum mismatch');
    expect(apiClient.post).toHaveBeenCalledTimes(2); // Initial + 1 retry
  });

  test('cancel mid-upload aborts and clears queue', async () => {
    jest.spyOn(apiClient, 'post').mockImplementation(() =>
      new Promise((resolve) => setTimeout(resolve, 1000))
    );

    const { result } = renderHook(() => useEvidenceUploadQueue('trade-1', 'token'));
    
    act(() => {
      result.current.enqueue([
        { uri: 'file://1', name: 'ev1.jpg', mimeType: 'image/jpeg' }
      ]);
    });

    await waitFor(() => {
      expect(result.current.uploadState.status).toBe('uploading');
    });

    act(() => {
      result.current.cancel();
    });

    expect(result.current.uploadState.status).toBe('idle');
  });

  test('persisted queue resumes after app restart', async () => {
    await evidenceQueueService.addToQueue({
      uri: 'file://pending',
      name: 'pending.jpg',
      mimeType: 'image/jpeg',
      tradeId: 'trade-1',
      enqueuedAt: Date.now() - 60000,
      attempts: 0
    });

    jest.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });

    const { result } = renderHook(() => useEvidenceUploadQueue('trade-1', 'token'));
    
    // Simulate mount resume
    act(() => {
      const persisted = await evidenceQueueService.loadQueue();
      result.current.enqueue(persisted.filter(p => p.tradeId === 'trade-1'));
    });

    await waitFor(() => {
      expect(result.current.uploadState.status).toBe('done');
    });

    expect(result.current.uploadState.uploadedCount).toBe(1);
  });
});
```

### Acceptance Criteria Checklist

- [ ] Retries bounded to 3 attempts with exponential backoff (1s, 2s, 4s)
- [ ] SHA-256 checksum computed client-side before upload
- [ ] Server checksum compared; mismatch triggers retry
- [ ] Per-item progress visible (name, percent, attempts, status)
- [ ] Queue persists to AsyncStorage; resumes on app restart
- [ ] Telemetry events emitted: enqueue, attempt, retry, success, failure, cancel
- [ ] No unbounded retry loops
- [ ] All tests pass: TypeScript, ESLint, Jest

---

## Issue #335: Push Notification Deep-Link Routing Matrix

### Problem Summary

Currently, `notificationRouting.ts` only maps `tradeId` payloads to `TradeDetail`. Notifications about disputes, admin actions, goals, and vaults fall back to the home screen with no coverage, so users tap and land somewhere unhelpful.

### Technical Specification

#### 1. Extend Routing Matrix

**File:** `mobile/src/services/notificationRouting.ts`

```typescript
import { parseDeepLink, type DeepLinkTarget } from '../constants/links';
import type { NotificationData } from './notification.service';

export const NOTIFICATION_HOME_TARGET: DeepLinkTarget = { screen: 'TradeList' };

/**
 * Routing matrix for push notification payloads (issue #335).
 *
 * Maps notification data to navigation targets with hostile-input validation.
 * Every unparseable or malformed payload falls back to home.
 */
export function targetForNotification(data: NotificationData | null | undefined): DeepLinkTarget {
  if (!data || typeof data !== 'object') {
    return NOTIFICATION_HOME_TARGET;
  }

  // Trade notifications
  if (data.tradeId) {
    return routeToTrade(data.tradeId);
  }

  // Dispute notifications
  if (data.disputeId) {
    return routeToDispute(data.disputeId);
  }

  // Admin notifications
  if (data.streamId && data.adminAction) {
    return routeToAdmin(data.streamId, data.adminAction);
  }

  // Goal/Vault notifications
  if (data.goalId) {
    return routeToGoal(data.goalId);
  }

  if (data.vaultAction) {
    return routeToVault();
  }

  // No recognizable payload
  return NOTIFICATION_HOME_TARGET;
}

function isValidId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    value !== 'undefined' &&
    value !== 'null' &&
    !value.includes('/') &&
    !value.includes('\\') &&
    value.length < 200 // Reasonable length limit
  );
}

function routeToTrade(tradeId: unknown): DeepLinkTarget {
  if (!isValidId(tradeId)) return NOTIFICATION_HOME_TARGET;
  
  const target = parseDeepLink(`/trades/${encodeURIComponent(tradeId.trim())}`);
  return target?.screen === 'TradeDetail' ? target : NOTIFICATION_HOME_TARGET;
}

function routeToDispute(disputeId: unknown): DeepLinkTarget {
  if (!isValidId(disputeId)) return NOTIFICATION_HOME_TARGET;
  
  const target = parseDeepLink(`/disputes/${encodeURIComponent(disputeId.trim())}`);
  return target?.screen === 'DisputeDetail' ? target : NOTIFICATION_HOME_TARGET;
}

function routeToAdmin(streamId: unknown, adminAction: unknown): DeepLinkTarget {
  if (!isValidId(streamId)) return NOTIFICATION_HOME_TARGET;
  if (typeof adminAction !== 'string') return NOTIFICATION_HOME_TARGET;

  // Map admin actions to screens
  const actionScreenMap: Record<string, keyof RootStackParamList> = {
    'clawback': 'AdminStreamsOverviewScreen',
    'lock': 'AdminStreamsOverviewScreen',
    'terminate': 'AdminStreamsOverviewScreen',
    'contract_update': 'AdminContractScreen',
    'batch_review': 'AdminTradesBatchScreen',
  };

  const screen = actionScreenMap[adminAction.toLowerCase()];
  if (!screen) return NOTIFICATION_HOME_TARGET;

  return {
    screen,
    params: { streamId: streamId.trim() }
  };
}

function routeToGoal(goalId: unknown): DeepLinkTarget {
  if (!isValidId(goalId)) return NOTIFICATION_HOME_TARGET;
  
  return {
    screen: 'GoalContributionHistoryScreen',
    params: { goalId: goalId.trim() }
  };
}

function routeToVault(): DeepLinkTarget {
  return { screen: 'VaultDashboard' };
}
```

#### 2. Extend NotificationData Type

**File:** `mobile/src/services/notification.service.ts`

```typescript
export interface NotificationData {
  // Trade notifications
  tradeId?: string;
  
  // Dispute notifications
  disputeId?: string;
  
  // Admin notifications
  streamId?: string;
  adminAction?: 'clawback' | 'lock' | 'terminate' | 'contract_update' | 'batch_review';
  
  // Goal/Vault notifications
  goalId?: string;
  vaultAction?: 'contribution' | 'withdrawal' | 'goal_complete';
  
  // Metadata
  title?: string;
  body?: string;
}
```

#### 3. Add Deep Link Validation Hook Tests

**File:** `mobile/src/hooks/useDeepLinkValidation.test.ts`

```typescript
import { renderHook } from '@testing-library/react-hooks';
import { useDeepLinkValidation } from '../useDeepLinkValidation';

describe('Issue #335: Deep link validation for notification routes', () => {
  test('valid trade deep link resolves to TradeDetail', () => {
    const { result } = renderHook(() => useDeepLinkValidation('/trades/trade-123'));
    
    expect(result.current.target).toEqual({
      screen: 'TradeDetail',
      params: { tradeId: 'trade-123' }
    });
    expect(result.current.isValid).toBe(true);
  });

  test('valid dispute deep link resolves to DisputeDetail', () => {
    const { result } = renderHook(() => useDeepLinkValidation('/disputes/dispute-456'));
    
    expect(result.current.target).toEqual({
      screen: 'DisputeDetail',
      params: { id: 'dispute-456' }
    });
    expect(result.current.isValid).toBe(true);
  });

  test('malformed trade id falls back to home', () => {
    const { result: empty } = renderHook(() => useDeepLinkValidation('/trades/'));
    expect(empty.current.target?.screen).toBe('TradeList');

    const { result: undefined } = renderHook(() => useDeepLinkValidation('/trades/undefined'));
    expect(undefined.current.target?.screen).toBe('TradeList');

    const { result: slash } = renderHook(() => useDeepLinkValidation('/trades/hack/../../admin'));
    expect(slash.current.target?.screen).toBe('TradeList');
  });

  test('cold start (app not running) resolves same as warm (app foregrounded)', () => {
    const coldLink = '/trades/trade-789';
    const { result: cold } = renderHook(() => useDeepLinkValidation(coldLink));
    
    // Simulate warm start (app already running)
    const { result: warm } = renderHook(() => useDeepLinkValidation(coldLink));
    
    expect(cold.current.target).toEqual(warm.current.target);
  });
});
```

#### 4. Table-Driven Routing Tests

**File:** `mobile/src/services/__tests__/notificationRouting.test.ts`

```typescript
import { targetForNotification, NOTIFICATION_HOME_TARGET } from '../notificationRouting';
import type { NotificationData } from '../notification.service';

describe('Issue #335: Notification routing matrix', () => {
  const testCases: Array<{
    name: string;
    data: NotificationData;
    expected: { screen: string; params?: Record<string, string> };
  }> = [
    // Trade routes
    {
      name: 'tradeId → TradeDetail',
      data: { tradeId: 'trade-123' },
      expected: { screen: 'TradeDetail', params: { tradeId: 'trade-123' } }
    },
    
    // Dispute routes
    {
      name: 'disputeId → DisputeDetail',
      data: { disputeId: 'dispute-456' },
      expected: { screen: 'DisputeDetail', params: { id: 'dispute-456' } }
    },
    
    // Admin routes
    {
      name: 'streamId + clawback → AdminStreamsOverview',
      data: { streamId: 'stream-789', adminAction: 'clawback' },
      expected: { screen: 'AdminStreamsOverviewScreen', params: { streamId: 'stream-789' } }
    },
    {
      name: 'streamId + contract_update → AdminContract',
      data: { streamId: 'stream-abc', adminAction: 'contract_update' },
      expected: { screen: 'AdminContractScreen', params: { streamId: 'stream-abc' } }
    },
    {
      name: 'streamId + batch_review → AdminTradesBatch',
      data: { streamId: 'stream-def', adminAction: 'batch_review' },
      expected: { screen: 'AdminTradesBatchScreen', params: { streamId: 'stream-def' } }
    },
    
    // Goal/Vault routes
    {
      name: 'goalId → GoalContributionHistory',
      data: { goalId: 'goal-123' },
      expected: { screen: 'GoalContributionHistoryScreen', params: { goalId: 'goal-123' } }
    },
    {
      name: 'vaultAction → VaultDashboard',
      data: { vaultAction: 'contribution' },
      expected: { screen: 'VaultDashboard' }
    },
  ];

  testCases.forEach(({ name, data, expected }) => {
    test(name, () => {
      const target = targetForNotification(data);
      expect(target).toEqual(expected);
    });
  });

  describe('malformed payloads fall back to home', () => {
    const malformedCases: Array<{ name: string; data: NotificationData }> = [
      { name: 'empty tradeId', data: { tradeId: '' } },
      { name: 'tradeId = "undefined"', data: { tradeId: 'undefined' } },
      { name: 'tradeId with slash', data: { tradeId: 'hack/../admin' } },
      { name: 'non-string tradeId', data: { tradeId: 123 as any } },
      { name: 'empty disputeId', data: { disputeId: '   ' } },
      { name: 'invalid adminAction', data: { streamId: 'stream-1', adminAction: 'hack' as any } },
      { name: 'streamId without adminAction', data: { streamId: 'stream-1' } },
      { name: 'null data', data: null as any },
      { name: 'empty object', data: {} },
    ];

    malformedCases.forEach(({ name, data }) => {
      test(name, () => {
        const target = targetForNotification(data);
        expect(target).toEqual(NOTIFICATION_HOME_TARGET);
      });
    });
  });

  test('hostile payload cannot navigate to admin screen with crafted id', () => {
    const hostile: NotificationData = {
      streamId: '../../../etc/passwd',
      adminAction: 'clawback'
    };
    
    const target = targetForNotification(hostile);
    expect(target).toEqual(NOTIFICATION_HOME_TARGET);
  });

  test('very long id is rejected', () => {
    const longId = 'a'.repeat(300);
    const target = targetForNotification({ tradeId: longId });
    expect(target).toEqual(NOTIFICATION_HOME_TARGET);
  });
});
```

#### 5. Update Deep Link Documentation

**File:** `mobile/docs/deep-linking.md`

Add routing matrix table:

```markdown
## Notification Routing Matrix (Issue #335)

| Payload Fields | Target Screen | Params | Notes |
|---------------|--------------|--------|-------|
| `tradeId` | `TradeDetail` | `{ tradeId }` | Primary trade notifications |
| `disputeId` | `DisputeDetail` | `{ id }` | Dispute resolution updates |
| `streamId` + `adminAction: clawback/lock/terminate` | `AdminStreamsOverviewScreen` | `{ streamId }` | Admin stream actions |
| `streamId` + `adminAction: contract_update` | `AdminContractScreen` | `{ streamId }` | Contract modifications |
| `streamId` + `adminAction: batch_review` | `AdminTradesBatchScreen` | `{ streamId }` | Bulk trade reviews |
| `goalId` | `GoalContributionHistoryScreen` | `{ goalId }` | Goal progress updates |
| `vaultAction` | `VaultDashboard` | - | Vault activity notifications |
| *any malformed* | `TradeList` (home) | - | Fallback for safety |

### Validation Rules

All IDs are validated against:
- Must be non-empty string
- Not `"undefined"` or `"null"` literals
- No path traversal characters (`/`, `\\`)
- Length under 200 characters
- Proper URL encoding
```

### Acceptance Criteria Checklist

- [ ] All 7 route types in matrix have passing enumerated tests
- [ ] Malformed payloads (empty, "undefined", slashes, non-string) fall back to home
- [ ] Deep links work cold (app not running) and warm (app foregrounded)
- [ ] Hostile payloads cannot navigate to admin screens with crafted IDs
- [ ] `useDeepLinkValidation` hook tested for all new routes
- [ ] `mobile/docs/deep-linking.md` documents the full matrix
- [ ] All tests pass: TypeScript, ESLint, Jest

---

## Integration & Testing Strategy

### Combined Test Run

```bash
cd mobile
pnpm install
pnpm type-check
pnpm lint
pnpm test
```

### Cross-Issue Dependencies

1. **Issue #332 → #333**: Offline drain may trigger evidence uploads from pending disputes
2. **Issue #333 → #332**: Evidence upload failures could create conflict scenarios
3. **Issue #335 → #332**: Notification taps on conflicted trades should show ConflictCard

### Database Migrations

Since `offline.service.ts` modifies SQLite schema, ensure migrations are idempotent:

```typescript
// In initDb():
await db.execAsync(`
  CREATE TABLE IF NOT EXISTS pending_trades (
    local_id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    conflict_code TEXT,          -- NEW
    conflict_message TEXT,       -- NEW
    can_retry INTEGER DEFAULT 1, -- NEW
    attempts INTEGER DEFAULT 0,  -- NEW
    created_at INTEGER NOT NULL
  );
  
  -- Add columns if upgrading existing schema
  PRAGMA table_info(pending_trades);
`);

// Check if columns exist, add if missing
const columns = await db.getAllAsync('PRAGMA table_info(pending_trades)');
const columnNames = columns.map((c: any) => c.name);

if (!columnNames.includes('conflict_code')) {
  await db.execAsync('ALTER TABLE pending_trades ADD COLUMN conflict_code TEXT');
}
// Repeat for other new columns
```

### Manual Testing Checklist

#### Issue #332
- [ ] Enable airplane mode, create trade, disable airplane mode → verify auto-drain
- [ ] Mock 409 conflict from server → verify ConflictCard shows in TradeDetailScreen
- [ ] Tap "Retry" on conflicted trade → verify status changes to pending
- [ ] Tap "Discard" → verify trade removed from list

#### Issue #333
- [ ] Capture 3 photos, upload → verify per-item progress
- [ ] Interrupt upload (kill app), restart → verify resume from persisted queue
- [ ] Mock checksum mismatch → verify retry + eventual error
- [ ] Upload 5 items with 2 failures → verify done state shows 3 success, 2 failed

#### Issue #335
- [ ] Send push notification with `tradeId` → tap → verify lands on TradeDetail
- [ ] Send notification with `disputeId` → verify lands on DisputeDetail
- [ ] Send admin notification with `streamId` + `clawback` → verify AdminStreamsOverview
- [ ] Send malformed notification (`tradeId: "undefined"`) → verify lands on TradeList
- [ ] Cold start: send notification while app killed → verify same routing as warm

---

## Estimated Timeline

- **Issue #332 (Offline Queue Drain):** 2-3 days
  - Day 1: Database schema, drain logic, conflict parsing
  - Day 2: ConflictCard UI, integration with TradeDetailScreen
  - Day 3: Tests, manual verification, edge cases

- **Issue #333 (Evidence Upload Retry):** 2-3 days
  - Day 1: Checksum computation, retry logic with backoff
  - Day 2: Queue persistence, resume on restart, telemetry
  - Day 3: Tests, UI for per-item progress, manual verification

- **Issue #335 (Notification Routing):** 1-2 days
  - Day 1: Routing matrix implementation, validation logic
  - Day 2: Tests (table-driven + hook tests), documentation

**Total:** 5-8 days for all three issues

---

## Notes

- All three issues are production-ready implementations requiring security review
- Database migrations must be tested on devices with existing data
- Telemetry events should integrate with existing crash/analytics service
- Conflict and retry UI should follow existing design system patterns
- Deep link routing should be coordinated with backend notification payload schema

---

## References

- Original Issues: [#332](https://github.com/Agrig8/Agrig8/issues/332), [#333](https://github.com/Agrig8/Agrig8/issues/333), [#335](https://github.com/Agrig8/Agrig8/issues/335)
- Related Files:
  - `mobile/src/services/offline.service.ts`
  - `mobile/src/hooks/useEvidenceUploadQueue.ts`
  - `mobile/src/services/notificationRouting.ts`
  - `mobile/src/hooks/useNetworkStatus.ts`
  - `mobile/src/constants/links.ts`
- Mobile README: `mobile/README.md`
- Deep Linking Docs: `mobile/docs/deep-linking.md`


---

## Issue #334: Harden Biometric Re-auth Gating for High-Value Actions

### Problem Summary

The existing `highValueReauth.ts` service requires biometric/passcode checks for trades above a threshold, but the precedence rules, currency conversion, and fallback behavior when no biometric hardware exists are under-specified and under-tested. Additionally, not all fund-release entry points in `TradeDetailScreen` route through this gate.

### Technical Specification

#### 1. Deterministic Threshold Resolution

**File:** `mobile/src/services/highValueReauth.ts`

Update threshold precedence: Feature Flag → Env Override → Default

```typescript
/**
 * Re-authentication for high-value trade confirmations (#269, #334).
 *
 * Above a threshold, confirming delivery or releasing funds first requires a
 * fresh biometric check, falling back to the device passcode. The threshold
 * is resolved with the following precedence:
 *
 * 1. Feature flag `high_value_trade_reauth` (value = USDC)
 * 2. Environment variable `EXPO_PUBLIC_HIGH_VALUE_THRESHOLD_USDC`
 * 3. DEFAULT_HIGH_VALUE_THRESHOLD_USDC = 1000
 *
 * Failing safe: unreadable flag or missing env means re-auth still required.
 */
export const HIGH_VALUE_REAUTH_FLAG = 'high_value_trade_reauth';
export const DEFAULT_HIGH_VALUE_THRESHOLD_USDC = 1000;

export interface ReauthPolicy {
  enabled: boolean;
  thresholdUsdc: number;
  source: 'flag' | 'env' | 'default';
}

/**
 * Resolve threshold with deterministic precedence.
 * Logs the source used without logging amounts (security).
 */
export function resolveThreshold(
  flag: ClientFeatureFlag | null,
  envOverride?: string | null
): { thresholdUsdc: number; source: 'flag' | 'env' | 'default' } {
  // Priority 1: Feature flag
  if (flag?.value !== undefined && typeof flag.value === 'number' && Number.isFinite(flag.value) && flag.value >= 0) {
    console.log('[highValueReauth] Threshold source: feature flag');
    return { thresholdUsdc: flag.value, source: 'flag' };
  }

  // Priority 2: Environment variable
  if (envOverride) {
    const parsed = parseFloat(envOverride);
    if (Number.isFinite(parsed) && parsed >= 0) {
      console.log('[highValueReauth] Threshold source: env override');
      return { thresholdUsdc: parsed, source: 'env' };
    }
  }

  // Priority 3: Default
  console.log('[highValueReauth] Threshold source: default');
  return { thresholdUsdc: DEFAULT_HIGH_VALUE_THRESHOLD_USDC, source: 'default' };
}

export function policyFromFlag(
  flag: ClientFeatureFlag | null,
  envOverride?: string | null
): ReauthPolicy {
  const { thresholdUsdc, source } = resolveThreshold(flag, envOverride);
  const enabled = flag?.enabled ?? true; // Fail-safe: enabled by default
  return { enabled, thresholdUsdc, source };
}

export async function loadReauthPolicy(
  api = featuresApi,
  envOverride?: string | null
): Promise<ReauthPolicy> {
  try {
    const flag = await api.getFlag(HIGH_VALUE_REAUTH_FLAG);
    return policyFromFlag(flag, envOverride);
  } catch {
    return policyFromFlag(null, envOverride);
  }
}
```

#### 2. Enhanced Reauthentication with Clear Blocking

**File:** `mobile/src/services/highValueReauth.ts`

Update `reauthenticate` to explicitly block when no biometric/passcode is enrolled:

```typescript
export async function reauthenticate(
  promptMessage: string,
  auth: LocalAuth = LocalAuthentication
): Promise<ReauthOutcome> {
  try {
    // Check hardware availability first
    const hasHardware = await auth.hasHardwareAsync();
    if (!hasHardware) {
      return {
        ok: false,
        reason: 'unavailable',
        message: 'Your device does not support biometric authentication. Set up a device passcode to confirm high-value trades.',
      };
    }

    // Check enrollment level
    const level = await auth.getEnrolledLevelAsync();
    if (level === LocalAuthentication.SecurityLevel.NONE) {
      return {
        ok: false,
        reason: 'unavailable',
        message: 'Set up a device passcode or biometrics in your device settings to confirm high-value trades.',
      };
    }

    // Attempt authentication
    const result = await auth.authenticateAsync({
      promptMessage,
      cancelLabel: 'Cancel',
      disableDeviceFallback: false, // Allow passcode fallback
      fallbackLabel: 'Use Passcode',
    });

    if (result.success) {
      console.log('[highValueReauth] Authentication succeeded');
      return { ok: true, required: true };
    }

    const cancelled = 
      result.error === 'user_cancel' || 
      result.error === 'system_cancel' || 
      result.error === 'app_cancel';

    if (cancelled) {
      console.log('[highValueReauth] Authentication cancelled by user');
      return { 
        ok: false, 
        reason: 'cancelled', 
        message: 'Authentication was cancelled. The action was not completed.' 
      };
    }

    console.error('[highValueReauth] Authentication failed', result.error);
    return { 
      ok: false, 
      reason: 'failed', 
      message: 'Authentication failed. Please try again or use your device passcode.' 
    };

  } catch (error) {
    console.error('[highValueReauth] Authentication error', error);
    return { 
      ok: false, 
      reason: 'failed', 
      message: 'Authentication failed due to an unexpected error. The action was not completed.' 
    };
  }
}
```

#### 3. BiometricLockOverlay Component

**File:** `mobile/src/components/BiometricLockOverlay.tsx` (create if not exists)

```typescript
import React from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { BlurView } from 'expo-blur';

interface BiometricLockOverlayProps {
  visible: boolean;
  message: string;
  onUnlock: () => Promise<void>;
}

export function BiometricLockOverlay({ visible, message, onUnlock }: BiometricLockOverlayProps) {
  if (!visible) return null;

  return (
    <BlurView intensity={90} style={StyleSheet.absoluteFill}>
      <View style={styles.container}>
        <View style={styles.card}>
          <ActivityIndicator size="large" color="#007AFF" />
          <Text style={styles.title}>Authentication Required</Text>
          <Text style={styles.message}>{message}</Text>
          <Text style={styles.hint}>
            Follow the prompt on your device to continue
          </Text>
        </View>
      </View>
    </BlurView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  card: {
    backgroundColor: 'white',
    borderRadius: 12,
    padding: 24,
    maxWidth: 320,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 5,
  },
  title: {
    fontSize: 20,
    fontWeight: '600',
    marginTop: 16,
    marginBottom: 8,
    textAlign: 'center',
  },
  message: {
    fontSize: 16,
    color: '#666',
    textAlign: 'center',
    marginBottom: 12,
  },
  hint: {
    fontSize: 14,
    color: '#999',
    textAlign: 'center',
  },
});
```

#### 4. Gate All Fund-Release Actions in TradeDetailScreen

**File:** `mobile/src/screens/TradeDetailScreen.tsx`

Ensure all fund-release entry points route through the re-auth gate:

```typescript
import { guardHighValueAction, loadReauthPolicy } from '../services/highValueReauth';
import { BiometricLockOverlay } from '../components/BiometricLockOverlay';
import { useState, useEffect } from 'react';

// Inside TradeDetailScreen component:
const [reauthInProgress, setReauthInProgress] = useState(false);
const [reauthMessage, setReauthMessage] = useState('');
const [reauthPolicy, setReauthPolicy] = useState<ReauthPolicy | null>(null);

useEffect(() => {
  loadReauthPolicy(undefined, process.env.EXPO_PUBLIC_HIGH_VALUE_THRESHOLD_USDC).then(setReauthPolicy);
}, []);

const handleConfirmDelivery = async () => {
  if (!trade) return;

  setReauthMessage('Confirm delivery for high-value trade');
  setReauthInProgress(true);

  const outcome = await guardHighValueAction(
    trade.amountUsdc,
    'Confirm delivery',
    { 
      policy: reauthPolicy ?? undefined,
      api: featuresApi
    }
  );

  setReauthInProgress(false);

  if (!outcome.ok) {
    Alert.alert('Authentication Required', outcome.message);
    return;
  }

  // Proceed with delivery confirmation
  try {
    await tradeApi.confirmDelivery(trade.id);
    // Update UI...
  } catch (error) {
    Alert.alert('Error', 'Failed to confirm delivery');
  }
};

const handleReleaseFunds = async () => {
  if (!trade) return;

  setReauthMessage('Release funds for high-value trade');
  setReauthInProgress(true);

  const outcome = await guardHighValueAction(
    trade.amountUsdc,
    'Release funds',
    { 
      policy: reauthPolicy ?? undefined,
      api: featuresApi
    }
  );

  setReauthInProgress(false);

  if (!outcome.ok) {
    Alert.alert('Authentication Required', outcome.message);
    return;
  }

  // Proceed with fund release
  try {
    await tradeApi.releaseFunds(trade.id);
    // Update UI...
  } catch (error) {
    Alert.alert('Error', 'Failed to release funds');
  }
};

const handleInitiateDispute = async () => {
  if (!trade) return;

  // Disputes on high-value trades also require re-auth
  if (parseFloat(trade.amountUsdc) > (reauthPolicy?.thresholdUsdc ?? 1000)) {
    setReauthMessage('Initiate dispute on high-value trade');
    setReauthInProgress(true);

    const outcome = await guardHighValueAction(
      trade.amountUsdc,
      'Initiate dispute',
      { 
        policy: reauthPolicy ?? undefined,
        api: featuresApi
      }
    );

    setReauthInProgress(false);

    if (!outcome.ok) {
      Alert.alert('Authentication Required', outcome.message);
      return;
    }
  }

  // Navigate to dispute screen
  navigation.navigate('DisputeDetail', { tradeId: trade.id });
};

// In render:
return (
  <View style={styles.container}>
    {/* Existing trade detail UI */}
    
    <BiometricLockOverlay
      visible={reauthInProgress}
      message={reauthMessage}
      onUnlock={async () => {
        // Overlay is informational; actual auth handled by guardHighValueAction
      }}
    />
  </View>
);
```

#### 5. Environment Variable Setup

**File:** `mobile/.env.example`

Add the new environment variable:

```bash
# High-value re-auth threshold override (USDC)
# Leave empty to use feature flag or default (1000 USDC)
EXPO_PUBLIC_HIGH_VALUE_THRESHOLD_USDC=
```

### Test Scenarios

**File:** `mobile/src/services/__tests__/highValueReauth.test.ts`

```typescript
import { resolveThreshold, policyFromFlag, requiresReauth, reauthenticate } from '../highValueReauth';
import * as LocalAuthentication from 'expo-local-authentication';

describe('Issue #334: Harden biometric re-auth gating', () => {
  describe('threshold precedence', () => {
    test('feature flag beats env override beats default', () => {
      const flag = { enabled: true, value: 500 };
      
      // Flag present: should use flag value
      expect(resolveThreshold(flag, '2500')).toEqual({
        thresholdUsdc: 500,
        source: 'flag'
      });
      
      // No flag, env present: should use env
      expect(resolveThreshold(null, '2500')).toEqual({
        thresholdUsdc: 2500,
        source: 'env'
      });
      
      // No flag, no env: should use default
      expect(resolveThreshold(null, null)).toEqual({
        thresholdUsdc: 1000,
        source: 'default'
      });
    });

    test('all three sources set: flag wins', () => {
      const flag = { enabled: true, value: 500 };
      const result = policyFromFlag(flag, '2500');
      
      expect(result).toEqual({
        enabled: true,
        thresholdUsdc: 500,
        source: 'flag'
      });
    });

    test('malformed env override falls back to default', () => {
      expect(resolveThreshold(null, 'invalid')).toEqual({
        thresholdUsdc: 1000,
        source: 'default'
      });
      
      expect(resolveThreshold(null, '-100')).toEqual({
        thresholdUsdc: 1000,
        source: 'default'
      });
    });
  });

  describe('boundary behavior', () => {
    const policy = { enabled: true, thresholdUsdc: 1000, source: 'default' as const };

    test('amount exactly at threshold: does not require reauth', () => {
      expect(requiresReauth(1000, policy)).toBe(false);
      expect(requiresReauth('1000.0000000', policy)).toBe(false);
    });

    test('amount one micro-USDC above threshold: requires reauth', () => {
      expect(requiresReauth(1000.0000001, policy)).toBe(true);
      expect(requiresReauth('1000.0000001', policy)).toBe(true);
    });

    test('amount one micro-USDC below threshold: does not require reauth', () => {
      expect(requiresReauth(999.9999999, policy)).toBe(false);
      expect(requiresReauth('999.9999999', policy)).toBe(false);
    });

    test('malformed amount: requires reauth (fail-safe)', () => {
      expect(requiresReauth('invalid', policy)).toBe(true);
      expect(requiresReauth('', policy)).toBe(true);
      expect(requiresReauth('1000.00000001234', policy)).toBe(true); // Too many decimals
    });
  });

  describe('reauthenticate outcomes', () => {
    const mockAuth = {
      hasHardwareAsync: jest.fn(),
      isEnrolledAsync: jest.fn(),
      getEnrolledLevelAsync: jest.fn(),
      authenticateAsync: jest.fn(),
    };

    beforeEach(() => {
      jest.clearAllMocks();
    });

    test('no biometric hardware: blocked with clear message', async () => {
      mockAuth.hasHardwareAsync.mockResolvedValue(false);
      
      const outcome = await reauthenticate('Test', mockAuth);
      
      expect(outcome).toEqual({
        ok: false,
        reason: 'unavailable',
        message: expect.stringContaining('does not support biometric')
      });
    });

    test('no enrolled biometrics or passcode: blocked with clear message', async () => {
      mockAuth.hasHardwareAsync.mockResolvedValue(true);
      mockAuth.getEnrolledLevelAsync.mockResolvedValue(LocalAuthentication.SecurityLevel.NONE);
      
      const outcome = await reauthenticate('Test', mockAuth);
      
      expect(outcome).toEqual({
        ok: false,
        reason: 'unavailable',
        message: expect.stringContaining('Set up a device passcode')
      });
    });

    test('authentication success', async () => {
      mockAuth.hasHardwareAsync.mockResolvedValue(true);
      mockAuth.getEnrolledLevelAsync.mockResolvedValue(LocalAuthentication.SecurityLevel.BIOMETRIC);
      mockAuth.authenticateAsync.mockResolvedValue({ success: true });
      
      const outcome = await reauthenticate('Test', mockAuth);
      
      expect(outcome).toEqual({
        ok: true,
        required: true
      });
    });

    test('user cancels authentication', async () => {
      mockAuth.hasHardwareAsync.mockResolvedValue(true);
      mockAuth.getEnrolledLevelAsync.mockResolvedValue(LocalAuthentication.SecurityLevel.BIOMETRIC);
      mockAuth.authenticateAsync.mockResolvedValue({ 
        success: false, 
        error: 'user_cancel' 
      });
      
      const outcome = await reauthenticate('Test', mockAuth);
      
      expect(outcome).toEqual({
        ok: false,
        reason: 'cancelled',
        message: expect.stringContaining('cancelled')
      });
    });

    test('authentication fails (wrong fingerprint)', async () => {
      mockAuth.hasHardwareAsync.mockResolvedValue(true);
      mockAuth.getEnrolledLevelAsync.mockResolvedValue(LocalAuthentication.SecurityLevel.BIOMETRIC);
      mockAuth.authenticateAsync.mockResolvedValue({ 
        success: false, 
        error: 'authentication_failed' 
      });
      
      const outcome = await reauthenticate('Test', mockAuth);
      
      expect(outcome).toEqual({
        ok: false,
        reason: 'failed',
        message: expect.stringContaining('failed')
      });
    });

    test('authentication throws error: fails gracefully', async () => {
      mockAuth.hasHardwareAsync.mockResolvedValue(true);
      mockAuth.getEnrolledLevelAsync.mockResolvedValue(LocalAuthentication.SecurityLevel.BIOMETRIC);
      mockAuth.authenticateAsync.mockRejectedValue(new Error('System error'));
      
      const outcome = await reauthenticate('Test', mockAuth);
      
      expect(outcome).toEqual({
        ok: false,
        reason: 'failed',
        message: expect.stringContaining('unexpected error')
      });
    });
  });
});
```

**File:** `mobile/src/screens/__tests__/TradeDetailScreen.test.tsx`

```typescript
describe('Issue #334: All fund-release actions gated', () => {
  test('confirm delivery on high-value trade requires reauth', async () => {
    const highValueTrade = { ...mockTrade, amountUsdc: '5000' };
    const mockGuard = jest.spyOn(highValueReauth, 'guardHighValueAction')
      .mockResolvedValue({ ok: true, required: true });

    const { getByText } = render(<TradeDetailScreen trade={highValueTrade} />);
    
    fireEvent.press(getByText('Confirm Delivery'));
    
    await waitFor(() => {
      expect(mockGuard).toHaveBeenCalledWith(
        '5000',
        'Confirm delivery',
        expect.any(Object)
      );
    });
  });

  test('release funds on high-value trade requires reauth', async () => {
    const highValueTrade = { ...mockTrade, amountUsdc: '10000' };
    const mockGuard = jest.spyOn(highValueReauth, 'guardHighValueAction')
      .mockResolvedValue({ ok: true, required: true });

    const { getByText } = render(<TradeDetailScreen trade={highValueTrade} />);
    
    fireEvent.press(getByText('Release Funds'));
    
    await waitFor(() => {
      expect(mockGuard).toHaveBeenCalledWith(
        '10000',
        'Release funds',
        expect.any(Object)
      );
    });
  });

  test('initiate dispute on high-value trade requires reauth', async () => {
    const highValueTrade = { ...mockTrade, amountUsdc: '3000' };
    const mockGuard = jest.spyOn(highValueReauth, 'guardHighValueAction')
      .mockResolvedValue({ ok: true, required: true });

    const { getByText } = render(<TradeDetailScreen trade={highValueTrade} />);
    
    fireEvent.press(getByText('Open Dispute'));
    
    await waitFor(() => {
      expect(mockGuard).toHaveBeenCalled();
    });
  });

  test('failed reauth blocks action and shows alert', async () => {
    const highValueTrade = { ...mockTrade, amountUsdc: '5000' };
    jest.spyOn(highValueReauth, 'guardHighValueAction')
      .mockResolvedValue({ 
        ok: false, 
        reason: 'cancelled', 
        message: 'Authentication cancelled' 
      });

    const mockAlert = jest.spyOn(Alert, 'alert');
    const { getByText } = render(<TradeDetailScreen trade={highValueTrade} />);
    
    fireEvent.press(getByText('Confirm Delivery'));
    
    await waitFor(() => {
      expect(mockAlert).toHaveBeenCalledWith(
        'Authentication Required',
        'Authentication cancelled'
      );
    });
    
    // Verify delivery was NOT confirmed
    expect(tradeApi.confirmDelivery).not.toHaveBeenCalled();
  });

  test('BiometricLockOverlay shows during reauth', async () => {
    const highValueTrade = { ...mockTrade, amountUsdc: '5000' };
    let resolveAuth: (value: any) => void;
    jest.spyOn(highValueReauth, 'guardHighValueAction')
      .mockReturnValue(new Promise(resolve => { resolveAuth = resolve; }));

    const { getByText, queryByText } = render(<TradeDetailScreen trade={highValueTrade} />);
    
    fireEvent.press(getByText('Confirm Delivery'));
    
    await waitFor(() => {
      expect(queryByText('Authentication Required')).toBeTruthy();
    });
    
    // Resolve auth
    resolveAuth!({ ok: true, required: true });
    
    await waitFor(() => {
      expect(queryByText('Authentication Required')).toBeFalsy();
    });
  });
});
```

### Documentation Update

**File:** `mobile/src/services/highValueReauth.ts` (header comment)

Add threshold precedence documentation:

```typescript
/**
 * Re-authentication for high-value trade confirmations (#269, #334).
 *
 * Above a threshold, confirming delivery or releasing funds first requires a
 * fresh biometric check, falling back to the device passcode.
 *
 * ## Threshold Precedence
 *
 * The threshold is resolved with the following priority (highest first):
 *
 * 1. **Feature Flag** — `high_value_trade_reauth` from featuresApi (value = USDC)
 * 2. **Environment Variable** — `EXPO_PUBLIC_HIGH_VALUE_THRESHOLD_USDC`
 * 3. **Default** — `DEFAULT_HIGH_VALUE_THRESHOLD_USDC = 1000`
 *
 * When all three are set, the feature flag wins. This allows server-side control
 * with per-environment overrides for testing. Logs show which source was used
 * without logging actual amounts (security).
 *
 * ## Fail-Safe Direction
 *
 * - Unreadable flag → re-auth still required (uses env or default)
 * - Malformed amount → re-auth required (never bypassed by parsing bugs)
 * - No biometric hardware → action blocked with clear message
 * - No enrolled biometrics/passcode → action blocked with clear message
 *
 * ## Covered Actions
 *
 * All fund-release entry points in `TradeDetailScreen` route through this gate:
 * - Confirm Delivery
 * - Release Funds
 * - Initiate Dispute (on high-value trades)
 *
 * @see TradeDetailScreen.tsx for integration
 * @see BiometricLockOverlay.tsx for UI during authentication
 */
```

### Acceptance Criteria Checklist

- [ ] Threshold precedence: Flag → Env → Default, deterministic and tested
- [ ] All three sources set: flag wins (covered by tests)
- [ ] Boundary behavior: exactly at threshold = no reauth, one micro-USDC above = reauth
- [ ] All fund-release actions in TradeDetailScreen gated (confirm delivery, release funds, initiate dispute)
- [ ] No biometric hardware: action blocked with clear explanatory message
- [ ] No enrolled biometrics/passcode: action blocked with clear message
- [ ] BiometricLockOverlay integrated and shows during authentication
- [ ] Fail-safe direction: unreadable flag still requires reauth
- [ ] Service header comment documents threshold precedence
- [ ] Environment variable added to `.env.example`
- [ ] All tests pass: TypeScript, ESLint, Jest

---

## Updated Timeline

With the addition of Issue #334:

- **Issue #332 (Offline Queue Drain):** 2-3 days
- **Issue #333 (Evidence Upload Retry):** 2-3 days
- **Issue #334 (Biometric Re-auth Hardening):** 1-2 days
  - Day 1: Threshold precedence, enhanced blocking, BiometricLockOverlay
  - Day 2: TradeDetailScreen integration, tests, documentation
- **Issue #335 (Notification Routing):** 1-2 days

**Total:** 6-10 days for all four issues

---

## Updated Cross-Issue Dependencies

1. **Issue #332 → #334**: Conflicted trade actions may require re-auth when retrying
2. **Issue #333 → #334**: Evidence submission for high-value disputes needs re-auth gate
3. **Issue #334 → #332**: Offline drain of high-value trades must check threshold before confirming
4. **Issue #335 → #334**: Deep links to high-value trade actions must trigger re-auth

---

## Updated References

- Original Issues: [#332](https://github.com/Agrig8/Agrig8/issues/332), [#333](https://github.com/Agrig8/Agrig8/issues/333), [#334](https://github.com/Agrig8/Agrig8/issues/334), [#335](https://github.com/Agrig8/Agrig8/issues/335)
- Additional Files for #334:
  - `mobile/src/services/highValueReauth.ts`
  - `mobile/src/components/BiometricLockOverlay.tsx` (new)
  - `mobile/src/screens/TradeDetailScreen.tsx`
  - `mobile/.env.example`
