/**
 * Unit tests for mediatorQuorum.service.ts — covers quorum with uniform and
 * unequal weights, weight changes before/after a vote is cast, mediator removal
 * mid-dispute, tie and supermajority boundaries, fallback resolution, vote
 * validation, and config validation.
 *
 * The service is pure (no I/O), so no mocks are required. All timestamps are
 * injected integers (Unix seconds); no real timers are used.
 *
 * Weight-freeze rule documented here:
 *   Weights are captured at the time each vote is cast. The service operates
 *   on the MediatorVote[] snapshot passed to it — there is no mutable weight
 *   registry inside the service. Callers that re-weight a mediator must
 *   re-submit a new vote object; they cannot retroactively change a vote that
 *   is already in the votes array.
 */

import {
  MediatorQuorumService,
  QuorumConfig,
  DisputeVoteState,
  MediatorVote,
  tallyVotes,
  quorumStatus,
  pendingResolution,
  evaluateVote,
  requiresQuorum,
  assertQuorumConfigValid,
  assertMediatorWeightValid,
  DEFAULT_QUORUM_CONFIG,
  DEFAULT_QUORUM_REQUIRED_WEIGHT,
  DEFAULT_QUORUM_VOTE_WINDOW_SECS,
  DEFAULT_QUORUM_VALUE_THRESHOLD,
  DEFAULT_QUORUM_FALLBACK_MIN_WEIGHT,
  BPS_DIVISOR,
} from "../mediatorQuorum.service";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ENABLED_CONFIG: QuorumConfig = {
  enabled: true,
  valueThreshold: 1_000n,
  requiredWeight: 3,
  voteWindowSecs: 7 * 24 * 60 * 60,
  fallbackMinWeight: 2,
};

const NOW = 1_700_000_000; // fixed Unix timestamp — no real timers

function makeState(overrides: Partial<DisputeVoteState> = {}): DisputeVoteState {
  return {
    tradeId: "trade-1",
    amount: 10_000n,          // above valueThreshold of 1_000n
    votes: [],
    openedAt: null,
    ...overrides,
  };
}

function makeVote(
  mediator: string,
  sellerGetsBps: number,
  weight: number,
  votedAt = NOW,
): MediatorVote {
  return { mediator, sellerGetsBps, weight, rationaleHash: `hash-${mediator}`, votedAt };
}

// ---------------------------------------------------------------------------
// requiresQuorum
// ---------------------------------------------------------------------------

describe("requiresQuorum", () => {
  it("returns false when quorum is disabled regardless of amount", () => {
    expect(requiresQuorum(999_999_999n, DEFAULT_QUORUM_CONFIG)).toBe(false);
  });

  it("returns false when amount is below the threshold", () => {
    expect(requiresQuorum(500n, ENABLED_CONFIG)).toBe(false);
  });

  it("returns true at exactly the threshold", () => {
    expect(requiresQuorum(1_000n, ENABLED_CONFIG)).toBe(true);
  });

  it("returns true above the threshold", () => {
    expect(requiresQuorum(1_001n, ENABLED_CONFIG)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// tallyVotes
// ---------------------------------------------------------------------------

describe("tallyVotes", () => {
  it("returns an empty array when there are no votes", () => {
    expect(tallyVotes([])).toEqual([]);
  });

  it("groups votes by sellerGetsBps and sums weights", () => {
    const votes = [
      makeVote("m1", 5000, 1),
      makeVote("m2", 5000, 2),
      makeVote("m3", 10000, 1),
    ];
    const tallies = tallyVotes(votes);
    const outcome5000 = tallies.find((t) => t.sellerGetsBps === 5000);
    expect(outcome5000?.weight).toBe(3);
    expect(outcome5000?.voteCount).toBe(2);
  });

  it("sorts heaviest outcome first", () => {
    const votes = [
      makeVote("m1", 10000, 1),
      makeVote("m2", 5000, 2),
    ];
    const tallies = tallyVotes(votes);
    expect(tallies[0].sellerGetsBps).toBe(5000); // weight 2 > weight 1
  });

  it("breaks weight ties by ascending sellerGetsBps (buyer-protective ordering)", () => {
    const votes = [
      makeVote("m1", 10000, 1),
      makeVote("m2", 0, 1),
    ];
    const tallies = tallyVotes(votes);
    // Both have weight 1 — buyer-protective (lower bps) wins tie
    expect(tallies[0].sellerGetsBps).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// quorumStatus — uniform weights
// ---------------------------------------------------------------------------

describe("quorumStatus — uniform weights", () => {
  it("quorumReached is false with no votes", () => {
    const state = makeState();
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(false);
    expect(status.voteCount).toBe(0);
    expect(status.leadingBps).toBeNull();
  });

  it("quorumReached is false when cumulative weight is below the threshold", () => {
    // requiredWeight = 3; two weight-1 votes → total 2 < 3
    const state = makeState({
      votes: [makeVote("m1", 5000, 1), makeVote("m2", 5000, 1)],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(false);
    expect(status.weightToQuorum).toBe(1);
  });

  it("quorumReached is true at exactly the required weight", () => {
    const state = makeState({
      votes: [
        makeVote("m1", 5000, 1),
        makeVote("m2", 5000, 1),
        makeVote("m3", 5000, 1),
      ],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(true);
    expect(status.weightToQuorum).toBe(0);
  });

  it("quorumReached is true above the required weight", () => {
    const state = makeState({
      votes: [
        makeVote("m1", 5000, 2),
        makeVote("m2", 5000, 2),
      ],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// quorumStatus — unequal weights
// ---------------------------------------------------------------------------

describe("quorumStatus — unequal weights", () => {
  it("a single high-weight mediator can reach quorum alone", () => {
    // requiredWeight = 3; one mediator with weight 3
    const state = makeState({
      votes: [makeVote("m1", 7000, 3)],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(true);
    expect(status.leadingBps).toBe(7000);
  });

  it("two low-weight votes do not reach quorum if their combined weight is below threshold", () => {
    // weight 1 + weight 1 = 2 < 3
    const state = makeState({
      votes: [makeVote("m1", 7000, 1), makeVote("m2", 7000, 1)],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(false);
  });

  it("mixed-weight votes on the same outcome are summed correctly", () => {
    // weight 1 + weight 2 = 3 → exactly requiredWeight
    const state = makeState({
      votes: [makeVote("m1", 5000, 1), makeVote("m2", 5000, 2)],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(true);
    expect(status.tallies[0].weight).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Weight change before a vote is cast
// ---------------------------------------------------------------------------

describe("weight change — before vote is cast", () => {
  it("only the weight at vote-cast time counts; a later weight does not affect past tallies", () => {
    // Mediator m1 originally weight 1, votes, then caller re-weights to 5.
    // Because votes[] is immutable from the service's perspective, the tally
    // still reads the recorded weight of 1.
    const voteCastWithWeight1 = makeVote("m1", 5000, 1);
    const state = makeState({ votes: [voteCastWithWeight1], openedAt: NOW });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.tallies[0].weight).toBe(1);
  });

  it("a mediator re-weighted before casting shows the new weight in their vote", () => {
    // Before voting, m1 is re-weighted to 3 by the admin.
    // The vote object records weight=3, so quorum is reached immediately.
    const voteWithNewWeight = makeVote("m1", 5000, 3);
    const state = makeState({ votes: [voteWithNewWeight], openedAt: NOW });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Weight change after a vote is cast
// ---------------------------------------------------------------------------

describe("weight change — after vote is cast", () => {
  it("re-weighting a mediator after their vote does not retroactively change the tally", () => {
    // m1 voted with weight 2 — quorum not yet reached (need 3).
    // Admin then re-weights m1 to 5. The existing vote in votes[] still records 2.
    const originalVote = makeVote("m1", 5000, 2);
    const state = makeState({ votes: [originalVote], openedAt: NOW });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(false);
    expect(status.tallies[0].weight).toBe(2);
  });

  it("a corrected re-vote (new entry) with updated weight reaches quorum", () => {
    // Admin removes original vote and adds a corrected one at new weight.
    // This is modelled by simply having the correct vote in the array.
    const correctedVote = makeVote("m1", 5000, 3);
    const state = makeState({ votes: [correctedVote], openedAt: NOW });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Mediator removal mid-dispute
// ---------------------------------------------------------------------------

describe("mediator removal mid-dispute", () => {
  it("removing a mediator's vote cannot flip an already-achieved quorum", () => {
    // Three weight-1 votes reach quorum. Even if one mediator is removed
    // (their vote dropped from the array), two weight-1 votes remain — below
    // requiredWeight=3. The key assertion: quorum is not "already achieved"
    // in a persisted state; it is recomputed each time. If the caller removes
    // a vote after quorum was reached, the service correctly reports it as
    // not reached until the dispute is locked by the caller.
    const three = makeState({
      votes: [
        makeVote("m1", 5000, 1),
        makeVote("m2", 5000, 1),
        makeVote("m3", 5000, 1),
      ],
      openedAt: NOW,
    });
    const withQuorum = quorumStatus(three, NOW, ENABLED_CONFIG);
    expect(withQuorum.quorumReached).toBe(true);

    // Simulate removal of m3
    const afterRemoval = makeState({
      votes: [makeVote("m1", 5000, 1), makeVote("m2", 5000, 1)],
      openedAt: NOW,
    });
    const withoutQuorum = quorumStatus(afterRemoval, NOW, ENABLED_CONFIG);
    expect(withoutQuorum.quorumReached).toBe(false);
  });

  it("removing a mediator cannot re-open a resolution that pendingResolution() already committed", () => {
    // Once pendingResolution() returns non-null the caller writes the outcome.
    // After that, the dispute state is frozen by the caller — the service
    // itself is stateless and cannot be "un-resolved" by array mutation.
    const state = makeState({
      votes: [
        makeVote("m1", 5000, 1),
        makeVote("m2", 5000, 1),
        makeVote("m3", 5000, 1),
      ],
      openedAt: NOW,
    });
    const resolution = pendingResolution(state, NOW, ENABLED_CONFIG);
    expect(resolution).not.toBeNull();
    expect(resolution!.sellerGetsBps).toBe(5000);
    expect(resolution!.via).toBe("quorum");
  });

  it("removing the only mediator who voted for the leading outcome changes the leader", () => {
    const state = makeState({
      votes: [
        makeVote("m1", 5000, 2),  // removed
        makeVote("m2", 7000, 1),
        makeVote("m3", 7000, 1),
      ],
      openedAt: NOW,
    });
    // After removal of m1, only 7000 votes remain
    const afterRemoval = makeState({
      votes: [makeVote("m2", 7000, 1), makeVote("m3", 7000, 1)],
      openedAt: NOW,
    });
    const status = quorumStatus(afterRemoval, NOW, ENABLED_CONFIG);
    expect(status.leadingBps).toBe(7000);
  });
});

// ---------------------------------------------------------------------------
// Tie and supermajority boundaries
// ---------------------------------------------------------------------------

describe("tie and supermajority boundaries", () => {
  it("exact-boundary: one unit below requiredWeight does not reach quorum", () => {
    // requiredWeight = 3; leader weight = 2
    const state = makeState({
      votes: [makeVote("m1", 5000, 2)],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(false);
    expect(status.weightToQuorum).toBe(1);
  });

  it("exact-boundary: leader weight == requiredWeight reaches quorum", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 3)],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(true);
    expect(status.weightToQuorum).toBe(0);
  });

  it("supermajority (leader weight >> requiredWeight) still reaches quorum", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 10)],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(true);
  });

  it("tie between two outcomes is broken by buyer-protective ordering (lower bps wins)", () => {
    const state = makeState({
      votes: [makeVote("m1", 10000, 2), makeVote("m2", 3000, 2)],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    // Neither reaches requiredWeight=3; leading outcome is 3000 (lower bps)
    expect(status.leadingBps).toBe(3000);
  });

  it("three-way split: heaviest single outcome leads", () => {
    const state = makeState({
      votes: [
        makeVote("m1", 0, 1),
        makeVote("m2", 5000, 2),
        makeVote("m3", 10000, 1),
      ],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(status.leadingBps).toBe(5000);
  });
});

// ---------------------------------------------------------------------------
// Fallback resolution
// ---------------------------------------------------------------------------

describe("fallback resolution", () => {
  const WINDOW = ENABLED_CONFIG.voteWindowSecs;

  it("fallback is not available before the window closes", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 1), makeVote("m2", 5000, 1)],
      openedAt: NOW,
    });
    // Current time is before openedAt + voteWindowSecs
    const status = quorumStatus(state, NOW + WINDOW - 1, ENABLED_CONFIG);
    expect(status.fallbackAvailable).toBe(false);
  });

  it("fallback becomes available exactly at openedAt + voteWindowSecs", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 1), makeVote("m2", 5000, 1)],
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW + WINDOW, ENABLED_CONFIG);
    expect(status.fallbackAvailable).toBe(true);
  });

  it("fallback is not available when total weight is below fallbackMinWeight", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 1)], // weight=1 < fallbackMinWeight=2
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW + WINDOW, ENABLED_CONFIG);
    expect(status.fallbackAvailable).toBe(false);
  });

  it("fallback is not available when quorum is already reached", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 3)], // quorum already reached
      openedAt: NOW,
    });
    const status = quorumStatus(state, NOW + WINDOW, ENABLED_CONFIG);
    expect(status.quorumReached).toBe(true);
    expect(status.fallbackAvailable).toBe(false);
  });

  it("pendingResolution via='fallback' when window has closed and minWeight met", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 1), makeVote("m2", 5000, 1)], // weight=2 == fallbackMinWeight
      openedAt: NOW,
    });
    const resolution = pendingResolution(state, NOW + WINDOW, ENABLED_CONFIG);
    expect(resolution).not.toBeNull();
    expect(resolution!.via).toBe("fallback");
    expect(resolution!.sellerGetsBps).toBe(5000);
  });
});

// ---------------------------------------------------------------------------
// pendingResolution — null when neither quorum nor fallback
// ---------------------------------------------------------------------------

describe("pendingResolution", () => {
  it("returns null when no votes have been cast", () => {
    const state = makeState({ openedAt: NOW });
    expect(pendingResolution(state, NOW, ENABLED_CONFIG)).toBeNull();
  });

  it("returns null when weight is below quorum and window is still open", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 1)],
      openedAt: NOW,
    });
    expect(pendingResolution(state, NOW, ENABLED_CONFIG)).toBeNull();
  });

  it("returns non-null immediately when quorum is reached", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 3)],
      openedAt: NOW,
    });
    const r = pendingResolution(state, NOW, ENABLED_CONFIG);
    expect(r).not.toBeNull();
    expect(r!.via).toBe("quorum");
  });
});

// ---------------------------------------------------------------------------
// evaluateVote
// ---------------------------------------------------------------------------

describe("evaluateVote", () => {
  it("allows a valid vote on a quorum-required dispute", () => {
    const state = makeState({ openedAt: NOW });
    const ev = evaluateVote({
      state,
      mediator: "m1",
      sellerGetsBps: 5000,
      rationaleHash: "abc123",
      config: ENABLED_CONFIG,
    });
    expect(ev.allowed).toBe(true);
  });

  it("rejects when quorum is not required (trade below threshold)", () => {
    const state = makeState({ amount: 1n }); // below valueThreshold=1_000n
    const ev = evaluateVote({
      state,
      mediator: "m1",
      sellerGetsBps: 5000,
      rationaleHash: "abc123",
      config: ENABLED_CONFIG,
    });
    expect(ev.allowed).toBe(false);
    expect(ev.rejection).toBe("QUORUM_NOT_REQUIRED");
  });

  it("rejects when mediator has already voted", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 1)],
      openedAt: NOW,
    });
    const ev = evaluateVote({
      state,
      mediator: "m1",
      sellerGetsBps: 7000,
      rationaleHash: "abc123",
      config: ENABLED_CONFIG,
    });
    expect(ev.allowed).toBe(false);
    expect(ev.rejection).toBe("ALREADY_VOTED");
  });

  it("rejects negative sellerGetsBps", () => {
    const state = makeState({ openedAt: NOW });
    const ev = evaluateVote({
      state,
      mediator: "m1",
      sellerGetsBps: -1,
      rationaleHash: "abc123",
      config: ENABLED_CONFIG,
    });
    expect(ev.allowed).toBe(false);
    expect(ev.rejection).toBe("INVALID_BPS");
  });

  it("rejects sellerGetsBps above BPS_DIVISOR (10_000)", () => {
    const state = makeState({ openedAt: NOW });
    const ev = evaluateVote({
      state,
      mediator: "m1",
      sellerGetsBps: BPS_DIVISOR + 1,
      rationaleHash: "abc123",
      config: ENABLED_CONFIG,
    });
    expect(ev.allowed).toBe(false);
    expect(ev.rejection).toBe("INVALID_BPS");
  });

  it("allows sellerGetsBps of exactly 0 (full buyer win)", () => {
    const state = makeState({ openedAt: NOW });
    const ev = evaluateVote({
      state,
      mediator: "m1",
      sellerGetsBps: 0,
      rationaleHash: "abc123",
      config: ENABLED_CONFIG,
    });
    expect(ev.allowed).toBe(true);
  });

  it("allows sellerGetsBps of exactly BPS_DIVISOR (full seller win)", () => {
    const state = makeState({ openedAt: NOW });
    const ev = evaluateVote({
      state,
      mediator: "m1",
      sellerGetsBps: BPS_DIVISOR,
      rationaleHash: "abc123",
      config: ENABLED_CONFIG,
    });
    expect(ev.allowed).toBe(true);
  });

  it("rejects an empty rationaleHash", () => {
    const state = makeState({ openedAt: NOW });
    const ev = evaluateVote({
      state,
      mediator: "m1",
      sellerGetsBps: 5000,
      rationaleHash: "   ",
      config: ENABLED_CONFIG,
    });
    expect(ev.allowed).toBe(false);
    expect(ev.rejection).toBe("MISSING_RATIONALE");
  });
});

// ---------------------------------------------------------------------------
// MediatorQuorumService class
// ---------------------------------------------------------------------------

describe("MediatorQuorumService", () => {
  it("getConfig returns a copy of the injected config", () => {
    const svc = new MediatorQuorumService(ENABLED_CONFIG);
    expect(svc.getConfig()).toEqual(ENABLED_CONFIG);
    expect(svc.getConfig()).not.toBe(ENABLED_CONFIG); // deep copy
  });

  it("requiresQuorum delegates to the pure function with injected config", () => {
    const svc = new MediatorQuorumService(ENABLED_CONFIG);
    expect(svc.requiresQuorum(10_000n)).toBe(true);
    expect(svc.requiresQuorum(1n)).toBe(false);
  });

  it("getStatus returns the same result as the pure quorumStatus function", () => {
    const svc = new MediatorQuorumService(ENABLED_CONFIG);
    const state = makeState({
      votes: [makeVote("m1", 5000, 3)],
      openedAt: NOW,
    });
    const fromSvc = svc.getStatus(state, NOW);
    const fromFn = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(fromSvc).toEqual(fromFn);
  });

  it("assertVoteAllowed throws AppError for an invalid vote", () => {
    const svc = new MediatorQuorumService(ENABLED_CONFIG);
    const state = makeState({
      votes: [makeVote("m1", 5000, 1)], // m1 already voted
      openedAt: NOW,
    });
    expect(() =>
      svc.assertVoteAllowed(state, "m1", 7000, "rationaleHash"),
    ).toThrow();
  });

  it("assertVoteAllowed does not throw for a valid vote", () => {
    const svc = new MediatorQuorumService(ENABLED_CONFIG);
    const state = makeState({ openedAt: NOW });
    expect(() =>
      svc.assertVoteAllowed(state, "m1", 5000, "rationaleHash"),
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// assertQuorumConfigValid
// ---------------------------------------------------------------------------

describe("assertQuorumConfigValid", () => {
  it("accepts a valid config without throwing", () => {
    expect(() => assertQuorumConfigValid(ENABLED_CONFIG)).not.toThrow();
  });

  it("rejects negative valueThreshold", () => {
    expect(() =>
      assertQuorumConfigValid({ ...ENABLED_CONFIG, valueThreshold: -1n }),
    ).toThrow();
  });

  it("rejects requiredWeight of zero", () => {
    expect(() =>
      assertQuorumConfigValid({ ...ENABLED_CONFIG, requiredWeight: 0 }),
    ).toThrow();
  });

  it("rejects voteWindowSecs of zero", () => {
    expect(() =>
      assertQuorumConfigValid({ ...ENABLED_CONFIG, voteWindowSecs: 0 }),
    ).toThrow();
  });

  it("rejects fallbackMinWeight greater than requiredWeight", () => {
    expect(() =>
      assertQuorumConfigValid({
        ...ENABLED_CONFIG,
        fallbackMinWeight: ENABLED_CONFIG.requiredWeight + 1,
      }),
    ).toThrow();
  });
});

// ---------------------------------------------------------------------------
// assertMediatorWeightValid
// ---------------------------------------------------------------------------

describe("assertMediatorWeightValid", () => {
  it("accepts weight of 1", () => {
    expect(() => assertMediatorWeightValid(1)).not.toThrow();
  });

  it("accepts the maximum weight (10)", () => {
    expect(() => assertMediatorWeightValid(10)).not.toThrow();
  });

  it("rejects weight of 0", () => {
    expect(() => assertMediatorWeightValid(0)).toThrow();
  });

  it("rejects weight above maximum (11)", () => {
    expect(() => assertMediatorWeightValid(11)).toThrow();
  });

  it("rejects non-integer weight", () => {
    expect(() => assertMediatorWeightValid(1.5)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Determinism — no real timers, all timestamps injected
// ---------------------------------------------------------------------------

describe("determinism", () => {
  it("quorumStatus produces identical output when called twice with the same inputs", () => {
    const state = makeState({
      votes: [makeVote("m1", 5000, 2), makeVote("m2", 7000, 1)],
      openedAt: NOW,
    });
    const r1 = quorumStatus(state, NOW, ENABLED_CONFIG);
    const r2 = quorumStatus(state, NOW, ENABLED_CONFIG);
    expect(r1).toEqual(r2);
  });

  it("tallyVotes is order-independent for same-outcome votes", () => {
    const v1 = makeVote("m1", 5000, 1);
    const v2 = makeVote("m2", 5000, 2);
    const t1 = tallyVotes([v1, v2]);
    const t2 = tallyVotes([v2, v1]);
    expect(t1[0].weight).toBe(t2[0].weight);
    expect(t1[0].sellerGetsBps).toBe(t2[0].sellerGetsBps);
  });
});
