/**
 * Pluggable fraud-signal provider hook (#210).
 *
 * Before a high-value trade is created the controller calls
 * `FraudSignalService.check()`.  A no-op default is shipped so behaviour is
 * unchanged until a real provider is wired in.
 *
 * Configuration
 * ─────────────
 * FRAUD_SIGNAL_THRESHOLD_USDC  – decimal USDC amount above which the hook
 *                                 fires.  Unset / blank → hook never fires.
 */

import { AppError, ErrorCode } from "../errors/errorCodes";
import { appLogger } from "../middleware/logger";
import { parseDecimalToStroops } from "../lib/money";
import { env } from "../config/env";
import { withSpan, recordEvent } from "../config/tracing";
import { isFeatureEnabled } from "./feature-flags.service";
import {
  FraudSignalProvider,
  FraudSignalContext,
  FraudSignalResult,
  NoopFraudSignalProvider,
  resolveFraudSignalProvider,
  FRAUD_SIGNAL_PROVIDER_FLAG,
  FRAUD_SIGNAL_PROVIDER_TIMEOUT_MS_ENV,
  DEFAULT_FRAUD_SIGNAL_PROVIDER_TIMEOUT_MS,
  CircuitBreaker,
  CircuitOpenError,
} from "./fraudSignal.provider";

export {
  FraudSignalProvider,
  FraudSignalContext,
  FraudSignalResult,
  NoopFraudSignalProvider,
  FRAUD_SIGNAL_PROVIDER_FLAG,
};

export const FRAUD_SIGNAL_THRESHOLD_ENV = "FRAUD_SIGNAL_THRESHOLD_USDC";

export class FraudSignalBlockedError extends AppError {
  constructor(reason: string) {
    super(
      ErrorCode.VALIDATION_ERROR,
      `Trade blocked by fraud-signal provider: ${reason}`,
      422,
    );
    this.name = "FraudSignalBlockedError";
  }
}

export class FraudSignalService {
  private readonly breaker: CircuitBreaker;

  constructor(
    private readonly provider: FraudSignalProvider = new NoopFraudSignalProvider(),
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    const timeoutMs = this.resolveTimeoutMs();
    this.breaker = new CircuitBreaker({
      name: "fraud-signal-provider",
      timeoutMs,
      failureThreshold: 5,
      resetTimeoutMs: 30_000,
    });
  }

  private resolveTimeoutMs(): number {
    const raw = this.env[FRAUD_SIGNAL_PROVIDER_TIMEOUT_MS_ENV]?.trim();
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) && parsed > 0
      ? parsed
      : DEFAULT_FRAUD_SIGNAL_PROVIDER_TIMEOUT_MS;
  }

  /** Parse the configured threshold into stroops, or null for "never fire". */
  private getThreshold(): bigint | null {
    const raw = this.env[FRAUD_SIGNAL_THRESHOLD_ENV]?.trim();
    if (!raw) return null;
    const stroops = parseDecimalToStroops(raw);
    return stroops > 0n ? stroops : null;
  }

  /**
   * Resolve the active provider. When the pluggable-provider feature flag is
   * disabled the default no-op provider is used so behaviour is unchanged.
   */
  private resolveProvider(): FraudSignalProvider {
    if (!isFeatureEnabled(FRAUD_SIGNAL_PROVIDER_FLAG)) {
      return new NoopFraudSignalProvider();
    }
    try {
      return resolveFraudSignalProvider(env);
    } catch (err) {
      appLogger.warn(
        { err: (err as Error).message },
        "Fraud signal provider resolution failed; falling back to no-op provider",
      );
      return new NoopFraudSignalProvider();
    }
  }

  /**
   * Invoke the provider with timeout-bounded circuit breaker semantics.
   * Provider errors fall back to the default no-op provider.
   */
  private async evaluateWithBreaker(
    provider: FraudSignalProvider,
    ctx: FraudSignalContext,
    correlationId?: string,
  ): Promise<FraudSignalResult> {
    return withSpan(
      "fraudSignal.provider.evaluate",
      {
        "fraud.provider": provider.constructor?.name ?? "unknown",
        "fraud.correlation_id": correlationId ?? "",
      },
      async () => {
        try {
          const result = await this.breaker.execute(() => provider.evaluate(ctx));
          recordEvent("fraudSignal.provider.outcome", {
            outcome: result.allowed ? "allowed" : "blocked",
            reason: result.reason,
            correlationId,
          });
          return result;
        } catch (err) {
          const isTimeout = err instanceof CircuitOpenError || (err as Error)?.name === "TimeoutError";
          recordEvent("fraudSignal.provider.outcome", {
            outcome: isTimeout ? "timeout" : "error",
            error: (err as Error)?.message,
            correlationId,
          });
          appLogger.warn(
            { err: (err as Error)?.message, correlationId },
            "Fraud signal provider failed; falling back to default provider",
          );
          return new NoopFraudSignalProvider().evaluate(ctx);
        }
      },
    );
  }

  /**
   * Run the fraud check if the trade exceeds the configured threshold.
   * Throws FraudSignalBlockedError when the provider rejects the trade.
   */
  async check(ctx: FraudSignalContext, correlationId?: string): Promise<void> {
    const threshold = this.getThreshold();
    if (threshold === null) return;

    const amountStroops = parseDecimalToStroops(ctx.amountUsdc);
    if (amountStroops <= threshold) return;

    appLogger.info(
      { buyer: ctx.buyerAddress.slice(0, 8), amountUsdc: ctx.amountUsdc, correlationId },
      "Fraud signal check: amount exceeds threshold",
    );

    const provider = this.resolveProvider();
    const result = await this.evaluateWithBreaker(provider, ctx, correlationId);
    if (!result.allowed) {
      throw new FraudSignalBlockedError(result.reason ?? "provider rejected trade");
    }
  }
}

export const fraudSignalService = new FraudSignalService();
