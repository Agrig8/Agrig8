/**
 * Feature flags — typed catalog shared with backend definitions.
 *
 * Architecture:
 *  1. `FLAG_CATALOG`  — single source of truth for all flag names + defaults.
 *  2. `getFeatureFlags()` — static env-var snapshot (SSR / build time).
 *  3. `fetchServerFlags()` — fetches the live catalog from /api/flags with
 *     stale-while-revalidate caching. On fetch failure the catalog default
 *     (fail-safe) is returned — kill-switch semantics.
 *
 * The flag names in FLAG_CATALOG MUST stay in sync with the backend's
 * feature-flags service. A CI script (`scripts/check-flag-catalog-drift.ts`)
 * enforces this by comparing against the backend endpoint.
 */

// ---------------------------------------------------------------------------
// Catalog — edit only here; both client code and CI drift-check use this.
// ---------------------------------------------------------------------------

/**
 * All known feature flags.
 * Default value is the FAIL-SAFE: what the flag resolves to when the server
 * cannot be reached or the flag is absent from the response.
 *
 * Convention:
 *  - UI-facing flags: `false` default (feature is OFF until explicitly enabled)
 *  - Kill-switch flags: `true` default (feature is ON unless disabled)
 */
export const FLAG_CATALOG = {
  /** Admin UI pages (streams, batch actions, feature toggles). */
  adminUI: false,
  /** Clawback action on admin stream detail screen. */
  clawbackUI: false,
  /** Advanced reporting dashboard tab. */
  advancedReporting: false,
  /** Offline-mode banner shown when NetInfo reports no connectivity. */
  offlineBanner: true,
  /** New trade-creation wizard (multi-step). */
  tradeWizardV2: false,
  /** Multi-currency display support (NGN + additional currencies). */
  multiCurrency: false,
} as const satisfies Record<string, boolean>;

export type FlagName = keyof typeof FLAG_CATALOG;

/** Runtime flag map — every key is a FlagName, value is boolean. */
export type FeatureFlags = { [K in FlagName]: boolean };

/** All registered flag names in catalog order. */
export const FLAG_NAMES = Object.keys(FLAG_CATALOG) as FlagName[];

// ---------------------------------------------------------------------------
// Typed flag registration — descriptions, audience, env vars and rollout
// context for every flag. Components and the admin catalog share this data.
// ---------------------------------------------------------------------------

/** Where the effective value of a flag came from. */
export type FlagSource = "remote" | "env" | "default";

/** Source for every registered flag. */
export type FlagSources = { [K in FlagName]: FlagSource };

/** How an environment variable overrides the flag. */
export type FlagEnvOverride = "enable" | "disable";

export interface FlagDefinition {
  name: FlagName;
  description: string;
  /** Who the flag affects. */
  audience: string;
  envVar: string;
  /** `enable`: env var enables when "true"; `disable`: env var disables when "true". */
  envOverride: FlagEnvOverride;
  /** Default rollout percentage when the flag is enabled (0-100). */
  rolloutPercentage?: number;
  /** Rollout is sticky per user key when true. */
  sticky?: boolean;
}

/** Single source of truth for flag metadata, keyed by FlagName. */
export const FLAG_DEFINITIONS: { [K in FlagName]: FlagDefinition } = {
  adminUI: {
    name: "adminUI",
    description: "Admin UI pages (streams, batch actions, feature toggles).",
    audience: "Admins",
    envVar: "NEXT_PUBLIC_ENABLE_ADMIN_UI",
    envOverride: "enable",
    sticky: true,
  },
  clawbackUI: {
    name: "clawbackUI",
    description: "Clawback action on admin stream detail screen.",
    audience: "Admins",
    envVar: "NEXT_PUBLIC_ENABLE_CLAWBACK_UI",
    envOverride: "enable",
    sticky: true,
  },
  advancedReporting: {
    name: "advancedReporting",
    description: "Advanced reporting dashboard tab.",
    audience: "Admins",
    envVar: "NEXT_PUBLIC_ENABLE_ADVANCED_REPORTING",
    envOverride: "enable",
    sticky: true,
  },
  offlineBanner: {
    name: "offlineBanner",
    description: "Offline-mode banner shown when NetInfo reports no connectivity.",
    audience: "All users",
    envVar: "NEXT_PUBLIC_DISABLE_OFFLINE_BANNER",
    envOverride: "disable",
  },
  tradeWizardV2: {
    name: "tradeWizardV2",
    description: "New trade-creation wizard (multi-step).",
    audience: "All users",
    envVar: "NEXT_PUBLIC_ENABLE_TRADE_WIZARD_V2",
    envOverride: "enable",
    sticky: true,
  },
  multiCurrency: {
    name: "multiCurrency",
    description: "Multi-currency display support (NGN + additional currencies).",
    audience: "All users",
    envVar: "NEXT_PUBLIC_ENABLE_MULTI_CURRENCY",
    envOverride: "enable",
    sticky: true,
  },
};

/** Ordered list of all flag definitions for UI rendering. */
export const FLAG_DEFINITION_LIST: FlagDefinition[] = FLAG_NAMES.map(
  (name) => FLAG_DEFINITIONS[name],
);

// ---------------------------------------------------------------------------
// Static env-var snapshot (SSR / jest / build-time use)
// ---------------------------------------------------------------------------

function readEnvOverride(
  definition: FlagDefinition,
  env: NodeJS.ProcessEnv = process.env,
): boolean | undefined {
  const raw = env[definition.envVar];
  if (raw === undefined) return undefined;
  return definition.envOverride === "disable" ? raw !== "true" : raw === "true";
}

/**
 * Get the current feature flags from NEXT_PUBLIC_* environment variables.
 * Falls back to the catalog default for any flag not set in env.
 *
 * Use `useFeatureFlags()` in React components for the server-fetched,
 * SWR-cached version.
 */
export function getFeatureFlags(): FeatureFlags {
  const result = {} as FeatureFlags;
  for (const name of FLAG_NAMES) {
    const envValue = readEnvOverride(FLAG_DEFINITIONS[name]);
    result[name] = envValue === undefined ? FLAG_CATALOG[name] : envValue;
  }
  return result;
}

/** Static sources for the env-var snapshot: env override or catalog default. */
export function getFlagSources(
  env: NodeJS.ProcessEnv = process.env,
): FlagSources {
  const result = {} as FlagSources;
  for (const name of FLAG_NAMES) {
    result[name] =
      env[FLAG_DEFINITIONS[name].envVar] === undefined ? "default" : "env";
  }
  return result;
}

/**
 * Determine the source per flag from a backend response and env overrides.
 * Precedence matches the server resolver: backend -> env -> catalog default.
 */
export function resolveFlagSources(
  backendPartial: Partial<FeatureFlags>,
  env: NodeJS.ProcessEnv = process.env,
): FlagSources {
  const result = {} as FlagSources;
  for (const name of FLAG_NAMES) {
    if (name in backendPartial) {
      result[name] = "remote";
    } else if (env[FLAG_DEFINITIONS[name].envVar] !== undefined) {
      result[name] = "env";
    } else {
      result[name] = "default";
    }
  }
  return result;
}

/** Check if a specific feature is enabled via env var. */
export function isFeatureEnabled(feature: FlagName): boolean {
  return getFeatureFlags()[feature];
}

/** @deprecated Use the FlagName-typed overload. */
export function isAdminUIEnabled(): boolean {
  return getFeatureFlags().adminUI;
}

// ---------------------------------------------------------------------------
// Rollout helpers — sticky bucketing and gradual exposure
// ---------------------------------------------------------------------------

/**
 * Deterministic 0-99 bucket for a string, using FNV-1a. Matches the backend
 * `hashToBucket` so client and server agree on rollout membership.
 */
export function hashRolloutBucket(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return Math.abs(hash) % 100;
}

/** Sticky bucket for a flag + user key. Same inputs always yield same bucket. */
export function getStickyRolloutBucket(
  flagName: FlagName | string,
  userKey: string,
): number {
  return hashRolloutBucket(`${flagName}:${userKey}`);
}

/**
 * Check whether a user key falls inside a percentage rollout.
 * - `percentage >= 100` (or undefined) -> everyone in.
 * - `percentage <= 0` -> nobody in.
 * - Missing user key -> not in rollout (no stable identity).
 */
export function isInStickyRollout(
  flagName: FlagName | string,
  userKey: string | null | undefined,
  percentage: number | undefined,
): boolean {
  if (percentage === undefined || percentage >= 100) return true;
  if (percentage <= 0) return false;
  if (!userKey) return false;
  return getStickyRolloutBucket(flagName, userKey) < percentage;
}

export interface FlagEvaluationOptions {
  /** Stable user key used for sticky rollout bucketing. */
  userKey?: string | null;
  /** Override the rollout percentage from the flag definition. */
  rolloutPercentage?: number;
}

/**
 * Gradual exposure helper: resolve a flag for a user, combining the flag's
 * effective boolean with its sticky percentage rollout.
 *
 * Gated UI must call this instead of reading raw booleans, so percentage
 * rollouts and sticky bucketing behave the same everywhere.
 */
export function evaluateFlagRollout(
  name: FlagName,
  flags: FeatureFlags,
  options: FlagEvaluationOptions = {},
): boolean {
  if (!flags[name]) return false;

  const definition = FLAG_DEFINITIONS[name];
  const percentage = options.rolloutPercentage ?? definition.rolloutPercentage;

  if (percentage === undefined || percentage >= 100) return true;
  if (!definition.sticky) return true;
  return isInStickyRollout(name, options.userKey, percentage);
}

// ---------------------------------------------------------------------------
// Catalog entries for admin UI
// ---------------------------------------------------------------------------

export interface FlagCatalogEntry {
  name: FlagName;
  enabled: boolean;
  description: string;
  audience: string;
  source: FlagSource;
  envVar: string;
  rolloutPercentage: number;
}

export interface ResolveCatalogOptions {
  sources?: Partial<FlagSources>;
  env?: NodeJS.ProcessEnv;
}

/** Build the full catalog of flags with effective state and source. */
export function resolveFlagCatalog(
  flags: FeatureFlags,
  options: ResolveCatalogOptions = {},
): FlagCatalogEntry[] {
  const env = options.env ?? process.env;
  const envSources = getFlagSources(env);

  return FLAG_DEFINITION_LIST.map((definition) => ({
    name: definition.name,
    enabled: flags[definition.name],
    description: definition.description,
    audience: definition.audience,
    source:
      options.sources?.[definition.name] ?? envSources[definition.name],
    envVar: definition.envVar,
    rolloutPercentage: definition.rolloutPercentage ?? 100,
  }));
}

// ---------------------------------------------------------------------------
// Server-fetched cache with stale-while-revalidate semantics
// ---------------------------------------------------------------------------

const SERVER_FLAGS_TTL_MS = 30_000; // 30 s — revalidate in background after this

export interface FlagSnapshot {
  flags: FeatureFlags;
  sources: FlagSources;
}

interface CacheEntry extends FlagSnapshot {
  fetchedAt: number;
  /** True while a background revalidation is in flight. */
  revalidating: boolean;
}

let _cache: CacheEntry | null = null;
let _inFlight: Promise<FlagSnapshot> | null = null;

/**
 * Fetch flags from the Next.js /api/flags bootstrap route.
 *
 * Kill-switch guarantee: if the request fails for any reason the function
 * returns the fail-safe catalog defaults instead of throwing. This means a
 * backend outage or network error disables risky features rather than
 * crashing the app.
 */
function catalogDefaultsSnapshot(): FlagSnapshot {
  return { flags: catalogDefaults(), sources: getFlagSources() };
}

async function fetchSnapshotFromServer(): Promise<FlagSnapshot> {
  try {
    const res = await fetch("/api/flags", {
      // No-store so the browser does not cache this behind Next.js; the
      // module-level cache above provides the SWR layer instead.
      cache: "no-store",
      next: { revalidate: 0 },
    });

    if (!res.ok) {
      console.warn(
        `[featureFlags] /api/flags responded ${res.status} — using catalog defaults`,
      );
      return catalogDefaultsSnapshot();
    }

    const json = (await res.json()) as {
      flags?: Partial<FeatureFlags>;
      sources?: Partial<FlagSources>;
    };
    return {
      flags: mergeFlagsWithDefaults(json.flags ?? {}),
      sources: mergeSourcesWithDefaults(json.sources ?? {}),
    };
  } catch (err) {
    // Network error, parse error, etc. — fail safe.
    console.warn(
      "[featureFlags] Failed to fetch server flags — using catalog defaults",
      err,
    );
    return catalogDefaultsSnapshot();
  }
}

/** Merge server-provided flags with catalog defaults for any missing keys. */
function mergeFlagsWithDefaults(partial: Partial<FeatureFlags>): FeatureFlags {
  const result = {} as FeatureFlags;
  for (const key of FLAG_NAMES) {
    result[key] =
      key in partial ? (partial[key] as boolean) : FLAG_CATALOG[key];
  }
  return result;
}

/** Merge server-provided sources with env/default sources for missing keys. */
function mergeSourcesWithDefaults(
  partial: Partial<FlagSources>,
): FlagSources {
  const fallback = getFlagSources();
  const result = {} as FlagSources;
  for (const key of FLAG_NAMES) {
    result[key] = key in partial ? (partial[key] as FlagSource) : fallback[key];
  }
  return result;
}

/** Return the catalog defaults as a plain FeatureFlags object. */
function catalogDefaults(): FeatureFlags {
  return mergeFlagsWithDefaults({});
}

/**
 * Fetch server flags + sources with stale-while-revalidate semantics.
 *
 * - First call: awaits the server fetch (cold start).
 * - Subsequent calls within TTL: returns cached snapshot immediately.
 * - After TTL: returns stale cache immediately and revalidates in background.
 * - On failure at any point: falls back to catalog defaults.
 */
export async function fetchFlagSnapshot(): Promise<FlagSnapshot> {
  const now = Date.now();

  if (_cache) {
    const age = now - _cache.fetchedAt;

    if (age < SERVER_FLAGS_TTL_MS) {
      // Fresh — return immediately.
      return { flags: _cache.flags, sources: _cache.sources };
    }

    // Stale — return cached flags now, revalidate in background.
    if (!_cache.revalidating) {
      _cache.revalidating = true;
      void fetchSnapshotFromServer().then((fresh) => {
        _cache = { ...fresh, fetchedAt: Date.now(), revalidating: false };
      });
    }
    return { flags: _cache.flags, sources: _cache.sources };
  }

  // No cache — deduplicate concurrent cold-start requests.
  if (_inFlight) return _inFlight;

  _inFlight = fetchSnapshotFromServer().then((snapshot) => {
    _cache = { ...snapshot, fetchedAt: Date.now(), revalidating: false };
    _inFlight = null;
    return snapshot;
  });

  return _inFlight;
}

/** Fetch server flags (kept for existing callers/tests). */
export async function fetchServerFlags(): Promise<FeatureFlags> {
  const { flags } = await fetchFlagSnapshot();
  return flags;
}

/** Force-invalidate the in-process SWR cache (useful for tests). */
export function invalidateFlagCache(): void {
  _cache = null;
  _inFlight = null;
}
