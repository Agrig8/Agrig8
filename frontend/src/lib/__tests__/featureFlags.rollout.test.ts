import {
  evaluateFlagRollout,
  getStickyRolloutBucket,
  hashRolloutBucket,
  isInStickyRollout,
  resolveFlagCatalog,
  resolveFlagSources,
  type FeatureFlags,
} from "../featureFlags";

describe("sticky-key rollout helpers", () => {
  it("resolves the same user key to the same bucket across evaluations", () => {
    const first = getStickyRolloutBucket("tradeWizardV2", "GUSER-123");
    const second = getStickyRolloutBucket("tradeWizardV2", "GUSER-123");
    const third = hashRolloutBucket("tradeWizardV2:GUSER-123");

    expect(first).toBe(second);
    expect(first).toBe(third);
  });

  it("keeps sticky rollout membership stable across repeated checks", () => {
    const evaluations = Array.from({ length: 5 }, () =>
      isInStickyRollout("tradeWizardV2", "GUSER-456", 50),
    );

    expect(new Set(evaluations).size).toBe(1);
  });

  it("returns buckets in the 0-99 range and different buckets for different keys", () => {
    const buckets = Array.from({ length: 50 }, (_, i) =>
      getStickyRolloutBucket("multiCurrency", `GUSER-${i}`),
    );

    for (const bucket of buckets) {
      expect(bucket).toBeGreaterThanOrEqual(0);
      expect(bucket).toBeLessThanOrEqual(99);
    }
    expect(new Set(buckets).size).toBeGreaterThan(1);
  });

  it("handles 0% and 100% rollouts deterministically", () => {
    expect(isInStickyRollout("multiCurrency", "GUSER-1", 0)).toBe(false);
    expect(isInStickyRollout("multiCurrency", "GUSER-1", 100)).toBe(true);
    expect(isInStickyRollout("multiCurrency", "GUSER-1", undefined)).toBe(true);
  });

  it("excludes users without a stable key from partial rollouts", () => {
    expect(isInStickyRollout("multiCurrency", null, 50)).toBe(false);
    expect(isInStickyRollout("multiCurrency", "", 50)).toBe(false);
  });

  it("combines the flag boolean with gradual exposure", () => {
    const flags = {
      adminUI: false,
      clawbackUI: false,
      advancedReporting: false,
      offlineBanner: true,
      tradeWizardV2: true,
      multiCurrency: true,
    } as FeatureFlags;

    expect(evaluateFlagRollout("tradeWizardV2", flags, { userKey: "GUSER-1" })).toBe(true);
    expect(
      evaluateFlagRollout("tradeWizardV2", flags, {
        userKey: "GUSER-1",
        rolloutPercentage: 0,
      }),
    ).toBe(false);
    expect(evaluateFlagRollout("adminUI", flags, { userKey: "GADMIN" })).toBe(false);
  });
});

describe("flag source resolution", () => {
  it("marks backend values as remote, explicit env vars as env, and others as default", () => {
    const sources = resolveFlagSources(
      { adminUI: true },
      { NEXT_PUBLIC_ENABLE_CLAWBACK_UI: "true" } as NodeJS.ProcessEnv,
    );

    expect(sources.adminUI).toBe("remote");
    expect(sources.clawbackUI).toBe("env");
    expect(sources.multiCurrency).toBe("default");
  });

  it("builds catalog entries with effective state and source", () => {
    const flags = {
      adminUI: true,
      clawbackUI: false,
      advancedReporting: false,
      offlineBanner: true,
      tradeWizardV2: false,
      multiCurrency: true,
    } as FeatureFlags;

    const entries = resolveFlagCatalog(flags, {
      sources: {
        adminUI: "remote",
        multiCurrency: "env",
      },
    });

    expect(entries).toHaveLength(6);
    expect(entries.find((entry) => entry.name === "adminUI")).toMatchObject({
      enabled: true,
      source: "remote",
      audience: "Admins",
    });
    expect(entries.find((entry) => entry.name === "multiCurrency")).toMatchObject({
      enabled: true,
      source: "env",
    });
    expect(entries.find((entry) => entry.name === "clawbackUI")?.source).toBe(
      "default",
    );
  });
});
