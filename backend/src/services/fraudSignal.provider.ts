import { env } from '../config/env';
import { logger } from '../utils/logger';

/**
 * Context passed to a fraud-signal provider when evaluating a trade or dispute.
 */
export interface FraudSignalContext {
  /** Unique identifier for the evaluation (used for tracing/correlation). */
  evaluationId: string;
  /** Correlation ID for tracing across services. */
  correlationId?: string;
  /** Trade identifier, when evaluating a trade. */
  tradeId?: string;
  /** Dispute identifier, when evaluating a dispute. */
  disputeId?: string;
  /** User identifier associated with the trade/dispute. */
  userId?: string;
  /** Amount involved in the trade/dispute, if applicable. */
  amount?: number;
  /** Currency code, if applicable. */
  currency?: string;
  /** Arbitrary additional metadata for the provider. */
  metadata?: Record<string, unknown>;
}

/**
 * A single scored fraud signal returned by a provider.
 */
export interface FraudSignal {
  /** Machine-readable reason code, e.g. "HIGH_VELOCITY". */
  reasonCode: string;
  /** Numeric score (provider-defined scale, typically 0..1). */
  score: number;
  /** Human-readable description of the signal. */
  description?: string;
  /** Optional severity level. */
  severity?: 'low' | 'medium' | 'high' | 'critical';
  /** Optional additional details. */
  details?: Record<string, unknown>;
}

/**
 * Result of a provider evaluation.
 */
export interface FraudSignalResult {
  /** Provider name that produced the result. */
  provider: string;
  /** Scored signals returned by the provider. */
  signals: FraudSignal[];
  /** Aggregate score across signals (provider-defined scale, typically 0..1). */
  score: number;
  /** Whether the provider recommends blocking the trade/dispute. */
  recommendedAction?: 'allow' | 'review' | 'block';
  /** Whether the result is neutral (no signals / no-op). */
  neutral?: boolean;
  /** Optional error message if the provider failed. */
  error?: string;
}

/**
 * Interface implemented by all fraud-signal providers.
 */
export interface FraudSignalProvider {
  /** Unique provider name used for configuration and registry lookup. */
  readonly name: string;
  /**
   * Evaluate the given context and return scored signals with reason codes.
   * Implementations should be resilient and avoid throwing where possible;
   * the registry will catch and fall back on errors.
   */
  evaluate(context: FraudSignalContext): Promise<FraudSignalResult>;
}

/**
 * Default no-op provider. Returns neutral signals and never blocks.
 */
export class NoopFraudSignalProvider implements FraudSignalProvider {
  readonly name = 'noop';

  async evaluate(context: FraudSignalContext): Promise<FraudSignalResult> {
    return {
      provider: this.name,
      signals: [],
      score: 0,
      recommendedAction: 'allow',
      neutral: true,
    };
  }
}

type ProviderFactory = () => FraudSignalProvider;

/**
 * Configuration-driven registry of fraud-signal providers.
 *
 * Deployments can register additional providers via `register()` without
 * touching call sites. The active provider is resolved from env
 * (`FRAUD_SIGNAL_PROVIDER`, defaulting to `noop`).
 */
export class FraudSignalProviderRegistry {
  private readonly factories = new Map<string, ProviderFactory>();
  private readonly instances = new Map<string, FraudSignalProvider>();
  private defaultProviderName: string;

  constructor(defaultProviderName: string = 'noop') {
    this.defaultProviderName = defaultProviderName;
    // Always register the built-in no-op provider.
    this.register('noop', () => new NoopFraudSignalProvider());
  }

  /**
   * Register a provider factory under a given name.
   */
  register(name: string, factory: ProviderFactory): void {
    if (!name || typeof name !== 'string') {
      throw new Error('FraudSignalProviderRegistry: provider name must be a non-empty string');
    }
    this.factories.set(name, factory);
    // Clear any cached instance so re-registration takes effect.
    this.instances.delete(name);
  }

  /**
   * Return the list of registered provider names.
   */
  list(): string[] {
    return Array.from(this.factories.keys());
  }

  /**
   * Whether a provider with the given name is registered.
   */
  has(name: string): boolean {
    return this.factories.has(name);
  }

  /**
   * Resolve a provider instance by name. Throws if unknown.
   */
  get(name: string): FraudSignalProvider {
    const cached = this.instances.get(name);
    if (cached) {
      return cached;
    }
    const factory = this.factories.get(name);
    if (!factory) {
      throw new Error(
        `FraudSignalProviderRegistry: unknown provider "${name}". Registered: ${this.list().join(', ')}`
      );
    }
    const instance = factory();
    this.instances.set(name, instance);
    return instance;
  }

  /**
   * Resolve the active provider based on configuration.
   * Falls back to the default provider if the configured name is unknown.
   */
  resolveActive(): FraudSignalProvider {
    const configured = this.defaultProviderName;
    if (this.has(configured)) {
      return this.get(configured);
    }
    logger.warn(
      `FraudSignalProviderRegistry: configured provider "${configured}" is not registered; falling back to "noop"`
    );
    return this.get('noop');
  }

  /**
   * Set the active provider name (used by configuration resolution).
   */
  setActive(name: string): void {
    this.defaultProviderName = name;
  }

  /**
   * Return the default (no-op) provider.
   */
  getDefault(): FraudSignalProvider {
    return this.get('noop');
  }
}

/**
 * Singleton registry instance, configured from env.
 */
export const fraudSignalProviderRegistry = new FraudSignalProviderRegistry(
  (env as unknown as { FRAUD_SIGNAL_PROVIDER?: string }).FRAUD_SIGNAL_PROVIDER || 'noop'
);

/**
 * Convenience helper to resolve the active provider.
 */
export function getActiveFraudSignalProvider(): FraudSignalProvider {
  return fraudSignalProviderRegistry.resolveActive();
}