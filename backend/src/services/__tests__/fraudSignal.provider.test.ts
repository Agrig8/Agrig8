import { EventEmitter } from 'events';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

jest.mock('../../../config/tracing', () => ({
  startSpan: jest.fn(() => ({
    setAttribute: jest.fn(),
    setStatus: jest.fn(),
    end: jest.fn(),
  })),
  recordEvent: jest.fn(),
  getCorrelationId: jest.fn(() => 'corr-test-123'),
}));

jest.mock('../../../config/env', () => ({
  env: {
    FRAUD_SIGNAL_PROVIDER: 'noop',
    FRAUD_SIGNAL_PROVIDER_TIMEOUT_MS: 50,
    FRAUD_SIGNAL_PROVIDER_ENABLED: true,
  },
}));

jest.mock('../../feature-flags.service', () => ({
  isFeatureEnabled: jest.fn(() => true),
}));

// ---------------------------------------------------------------------------
// Imports under test
// ---------------------------------------------------------------------------

import {
  FraudSignalProvider,
  FraudSignalContext,
  FraudSignalResult,
  NoopFraudSignalProvider,
  FraudSignalProviderRegistry,
  evaluateFraudSignals,
  resetProviderEvaluationCache,
} from '../fraudSignal.provider';
import { validateFraudSignalProviderConfig } from '../../../config/envValidator';
import { recordEvent, startSpan } from '../../../config/tracing';
import { isFeatureEnabled } from '../../feature-flags.service';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeContext(overrides: Partial<FraudSignalContext> = {}): FraudSignalContext {
  return {
    tradeId: 'trade-1',
    userId: 'user-1',
    amount: 100,
    currency: 'USD',
    correlationId: 'corr-test-123',
    ...overrides,
  };
}

class RiskyStubProvider implements FraudSignalProvider {
  readonly name = 'risky-stub';
  evaluate = jest.fn(async (ctx: FraudSignalContext): Promise<FraudSignalResult> => ({
    provider: this.name,
    score: 0.92,
    signals: [
      { code: 'HIGH_RISK_AMOUNT', severity: 'high', weight: 0.7 },
      { code: 'NEW_ACCOUNT', severity: 'medium', weight: 0.22 },
    ],
    metadata: { tradeId: ctx.tradeId },
  }));
}

class FailingProvider implements FraudSignalProvider {
  readonly name = 'failing';
  evaluate = jest.fn(async (): Promise<FraudSignalResult> => {
    throw new Error('provider exploded');
  });
}

class SlowProvider implements FraudSignalProvider {
  readonly name = 'slow';
  evaluate = jest.fn(
    (): Promise<FraudSignalResult> =>
      new Promise((resolve) => {
        setTimeout(
          () =>
            resolve({
              provider: 'slow',
              score: 0.5,
              signals: [],
            }),
          5_000,
        );
      }),
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('fraudSignal.provider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetProviderEvaluationCache();
    (isFeatureEnabled as jest.Mock).mockReturnValue(true);
  });

  describe('NoopFraudSignalProvider', () => {
    it('returns neutral signals', async () => {
      const provider = new NoopFraudSignalProvider();
      const result = await provider.evaluate(makeContext());

      expect(result.provider).toBe('noop');
      expect(result.score).toBe(0);
      expect(result.signals).toEqual([]);
    });
  });

  describe('stub risky provider', () => {
    it('surfaces provider signals unchanged', async () => {
      const provider = new RiskyStubProvider();
      const result = await provider.evaluate(makeContext());

      expect(result.provider).toBe('risky-stub');
      expect(result.score).toBe(0.92);
      expect(result.signals).toEqual([
        { code: 'HIGH_RISK_AMOUNT', severity: 'high', weight: 0.7 },
        { code: 'NEW_ACCOUNT', severity: 'medium', weight: 0.22 },
      ]);
    });

    it('passes signals through evaluateFraudSignals unchanged', async () => {
      const provider = new RiskyStubProvider();
      const registry = new FraudSignalProviderRegistry();
      registry.register(provider);
      registry.setDefault('risky-stub');

      const result = await evaluateFraudSignals(makeContext(), { registry });

      expect(result.provider).toBe('risky-stub');
      expect(result.score).toBe(0.92);
      expect(result.signals).toHaveLength(2);
    });
  });

  describe('provider error fallback', () => {
    it('falls back to the default provider when the selected provider throws', async () => {
      const failing = new FailingProvider();
      const registry = new FraudSignalProviderRegistry();
      registry.register(failing);
      registry.register(new NoopFraudSignalProvider());
      registry.setDefault('noop');

      const result = await evaluateFraudSignals(makeContext(), {
        registry,
        providerName: 'failing',
      });

      expect(failing.evaluate).toHaveBeenCalledTimes(1);
      expect(result.provider).toBe('noop');
      expect(result.score).toBe(0);
      expect(result.signals).toEqual([]);
      expect(result.fallback).toBe(true);
    });

    it('records a structured event when falling back', async () => {
      const failing = new FailingProvider();
      const registry = new FraudSignalProviderRegistry();
      registry.register(failing);
      registry.register(new NoopFraudSignalProvider());
      registry.setDefault('noop');

      await evaluateFraudSignals(makeContext(), {
        registry,
        providerName: 'failing',
      });

      expect(recordEvent).toHaveBeenCalledWith(
        'fraud_signal.provider_fallback',
        expect.objectContaining({
          provider: 'failing',
          fallbackProvider: 'noop',
          correlationId: 'corr-test-123',
        }),
      );
    });
  });

  describe('timeout handling', () => {
    it('aborts the external call when the provider exceeds the timeout', async () => {
      const slow = new SlowProvider();
      const registry = new FraudSignalProviderRegistry();
      registry.register(slow);
      registry.register(new NoopFraudSignalProvider());
      registry.setDefault('noop');

      const result = await evaluateFraudSignals(makeContext(), {
        registry,
        providerName: 'slow',
        timeoutMs: 25,
      });

      expect(slow.evaluate).toHaveBeenCalledTimes(1);
      expect(result.provider).toBe('noop');
      expect(result.fallback).toBe(true);
      expect(result.timedOut).toBe(true);
    });

    it('records a timeout event with correlation ID', async () => {
      const slow = new SlowProvider();
      const registry = new FraudSignalProviderRegistry();
      registry.register(slow);
      registry.register(new NoopFraudSignalProvider());
      registry.setDefault('noop');

      await evaluateFraudSignals(makeContext(), {
        registry,
        providerName: 'slow',
        timeoutMs: 25,
      });

      expect(recordEvent).toHaveBeenCalledWith(
        'fraud_signal.provider_timeout',
        expect.objectContaining({
          provider: 'slow',
          correlationId: 'corr-test-123',
        }),
      );
    });
  });

  describe('registry selection', () => {
    it('selects the provider named in configuration', async () => {
      const risky = new RiskyStubProvider();
      const registry = new FraudSignalProviderRegistry();
      registry.register(risky);
      registry.register(new NoopFraudSignalProvider());
      registry.setDefault('noop');

      const result = await evaluateFraudSignals(makeContext(), {
        registry,
        providerName: 'risky-stub',
      });

      expect(risky.evaluate).toHaveBeenCalledTimes(1);
      expect(result.provider).toBe('risky-stub');
    });

    it('uses the default provider when no provider name is supplied', async () => {
      const registry = new FraudSignalProviderRegistry();
      registry.register(new NoopFraudSignalProvider());
      registry.setDefault('noop');

      const result = await evaluateFraudSignals(makeContext(), { registry });

      expect(result.provider).toBe('noop');
    });

    it('throws when registering a duplicate provider name', () => {
      const registry = new FraudSignalProviderRegistry();
      registry.register(new NoopFraudSignalProvider());

      expect(() => registry.register(new NoopFraudSignalProvider())).toThrow(
        /already registered/i,
      );
    });

    it('throws when selecting an unknown provider', () => {
      const registry = new FraudSignalProviderRegistry();
      registry.register(new NoopFraudSignalProvider());
      registry.setDefault('noop');

      expect(() => registry.get('does-not-exist')).toThrow(/unknown provider/i);
    });
  });

  describe('env validation', () => {
    it('accepts a known provider name', () => {
      expect(() =>
        validateFraudSignalProviderConfig({
          FRAUD_SIGNAL_PROVIDER: 'noop',
          FRAUD_SIGNAL_PROVIDER_TIMEOUT_MS: 1000,
        }),
      ).not.toThrow();
    });

    it('fails startup validation for an unknown provider name', () => {
      expect(() =>
        validateFraudSignalProviderConfig({
          FRAUD_SIGNAL_PROVIDER: 'totally-unknown-vendor',
          FRAUD_SIGNAL_PROVIDER_TIMEOUT_MS: 1000,
        }),
      ).toThrow(/unknown fraud signal provider/i);
    });

    it('fails startup validation for a non-positive timeout', () => {
      expect(() =>
        validateFraudSignalProviderConfig({
          FRAUD_SIGNAL_PROVIDER: 'noop',
          FRAUD_SIGNAL_PROVIDER_TIMEOUT_MS: 0,
        }),
      ).toThrow(/timeout/i);
    });
  });

  describe('trade-path invocation', () => {
    it('invokes provider evaluation once per evaluation context', async () => {
      const risky = new RiskyStubProvider();
      const registry = new FraudSignalProviderRegistry();
      registry.register(risky);
      registry.setDefault('risky-stub');

      const ctx = makeContext({ tradeId: 'trade-once' });
      await evaluateFraudSignals(ctx, { registry, providerName: 'risky-stub' });
      await evaluateFraudSignals(ctx, { registry, providerName: 'risky-stub' });

      // Cache dedupes repeated evaluations for the same context.
      expect(risky.evaluate).toHaveBeenCalledTimes(1);
    });

    it('invokes provider again for a different evaluation context', async () => {
      const risky = new RiskyStubProvider();
      const registry = new FraudSignalProviderRegistry();
      registry.register(risky);
      registry.setDefault('risky-stub');

      await evaluateFraudSignals(makeContext({ tradeId: 'trade-a' }), {
        registry,
        providerName: 'risky-stub',
      });
      await evaluateFraudSignals(makeContext({ tradeId: 'trade-b' }), {
        registry,
        providerName: 'risky-stub',
      });

      expect(risky.evaluate).toHaveBeenCalledTimes(2);
    });

    it('makes the outcome traceable by correlation ID', async () => {
      const risky = new RiskyStubProvider();
      const registry = new FraudSignalProviderRegistry();
      registry.register(risky);
      registry.setDefault('risky-stub');

      await evaluateFraudSignals(makeContext({ correlationId: 'corr-abc' }), {
        registry,
        providerName: 'risky-stub',
      });

      expect(startSpan).toHaveBeenCalledWith(
        'fraud_signal.evaluate',
        expect.objectContaining({ correlationId: 'corr-abc' }),
      );
      expect(recordEvent).toHaveBeenCalledWith(
        'fraud_signal.provider_evaluated',
        expect.objectContaining({
          provider: 'risky-stub',
          correlationId: 'corr-abc',
        }),
      );
    });
  });

  describe('feature flag gating', () => {
    it('skips provider evaluation when the feature flag is disabled', async () => {
      (isFeatureEnabled as jest.Mock).mockReturnValue(false);

      const risky = new RiskyStubProvider();
      const registry = new FraudSignalProviderRegistry();
      registry.register(risky);
      registry.setDefault('risky-stub');

      const result = await evaluateFraudSignals(makeContext(), {
        registry,
        providerName: 'risky-stub',
      });

      expect(risky.evaluate).not.toHaveBeenCalled();
      expect(result.provider).toBe('noop');
      expect(result.score).toBe(0);
    });
  });
});

// Keep EventEmitter import used to avoid unused-import lint errors in some configs.
void EventEmitter;