import * as StellarSdk from "@stellar/stellar-sdk";
import { decodeContractEvent } from "../eventDecoder";
import { EventType } from "../../types/events";

function symbolTopic(symbol: string): StellarSdk.xdr.ScVal {
  return StellarSdk.nativeToScVal(symbol, { type: "symbol" });
}

describe("decodeContractEvent", () => {
  const contractId = "CFALLBACK";

  it("decodes a stream_clawback event into a typed ParsedEvent", () => {
    const rawEvent = {
      topic: [symbolTopic("stream_clawback"), symbolTopic("trade-1")],
      value: undefined,
      ledger: 100,
      contractId,
      id: "evt-1",
    } as unknown as StellarSdk.rpc.Api.EventResponse;

    const parsed = decodeContractEvent(rawEvent, contractId);

    expect(parsed).not.toBeNull();
    expect(parsed?.eventType).toBe(EventType.StreamClawback);
    expect(parsed?.contractId).toBe(contractId);
    expect(parsed?.eventId).toBe("evt-1");
  });

  it("returns null for an event with an empty topic array", () => {
    const rawEvent = {
      topic: [],
      ledger: 1,
      contractId,
      id: "evt-2",
    } as unknown as StellarSdk.rpc.Api.EventResponse;

    expect(decodeContractEvent(rawEvent, contractId)).toBeNull();
  });

  it("returns null for an event with a missing topic", () => {
    const rawEvent = {
      ledger: 1,
      contractId,
      id: "evt-3",
    } as unknown as StellarSdk.rpc.Api.EventResponse;

    expect(decodeContractEvent(rawEvent, contractId)).toBeNull();
  });

  it("returns null for an unrecognized event symbol instead of throwing", () => {
    const rawEvent = {
      topic: [symbolTopic("SomeUnknownEvent")],
      ledger: 1,
      contractId,
      id: "evt-4",
    } as unknown as StellarSdk.rpc.Api.EventResponse;

    expect(decodeContractEvent(rawEvent, contractId)).toBeNull();
  });

  it("returns null instead of throwing when the topic value is malformed", () => {
    const rawEvent = {
      topic: [{ not: "a valid ScVal" }],
      ledger: 1,
      contractId,
      id: "evt-5",
    } as unknown as StellarSdk.rpc.Api.EventResponse;

    expect(decodeContractEvent(rawEvent, contractId)).toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Issue #277 — clawback lifecycle event decoding
  // ---------------------------------------------------------------------------

  describe("clawback lifecycle events (Issue #277)", () => {
    it("decodes CLWCHG (ClawbackEnabledChanged) into ClawbackEnabledChanged event type", () => {
      const rawEvent = {
        topic: [symbolTopic("CLWCHG")],
        value: undefined,
        ledger: 200,
        contractId,
        id: "evt-clwchg-1",
      } as unknown as StellarSdk.rpc.Api.EventResponse;

      const parsed = decodeContractEvent(rawEvent, contractId);

      expect(parsed).not.toBeNull();
      expect(parsed?.eventType).toBe(EventType.ClawbackEnabledChanged);
      expect(parsed?.eventId).toBe("evt-clwchg-1");
    });

    it("decodes CLWQUE (ClawbackQueued) into ClawbackQueued event type", () => {
      const rawEvent = {
        topic: [symbolTopic("CLWQUE"), symbolTopic("42")],
        value: undefined,
        ledger: 201,
        contractId,
        id: "evt-clwque-1",
      } as unknown as StellarSdk.rpc.Api.EventResponse;

      const parsed = decodeContractEvent(rawEvent, contractId);

      expect(parsed).not.toBeNull();
      expect(parsed?.eventType).toBe(EventType.ClawbackQueued);
    });

    it("decodes CLWCAN (ClawbackCancelled) into ClawbackCancelled event type", () => {
      const rawEvent = {
        topic: [symbolTopic("CLWCAN"), symbolTopic("42")],
        value: undefined,
        ledger: 202,
        contractId,
        id: "evt-clwcan-1",
      } as unknown as StellarSdk.rpc.Api.EventResponse;

      const parsed = decodeContractEvent(rawEvent, contractId);

      expect(parsed).not.toBeNull();
      expect(parsed?.eventType).toBe(EventType.ClawbackCancelled);
    });

    it("decodes ADMEXE (AdminClawbackExecuted) into AdminClawbackExecuted event type", () => {
      const rawEvent = {
        topic: [symbolTopic("ADMEXE"), symbolTopic("42")],
        value: undefined,
        ledger: 203,
        contractId,
        id: "evt-admexe-1",
      } as unknown as StellarSdk.rpc.Api.EventResponse;

      const parsed = decodeContractEvent(rawEvent, contractId);

      expect(parsed).not.toBeNull();
      expect(parsed?.eventType).toBe(EventType.AdminClawbackExecuted);
    });

    it("decodes legacy alias clawback_enabled_changed into ClawbackEnabledChanged", () => {
      const rawEvent = {
        topic: [symbolTopic("clawback_enabled_changed")],
        value: undefined,
        ledger: 204,
        contractId,
        id: "evt-clwchg-legacy",
      } as unknown as StellarSdk.rpc.Api.EventResponse;

      const parsed = decodeContractEvent(rawEvent, contractId);

      expect(parsed).not.toBeNull();
      expect(parsed?.eventType).toBe(EventType.ClawbackEnabledChanged);
    });

    it("decodes legacy alias clawback_queued into ClawbackQueued", () => {
      const rawEvent = {
        topic: [symbolTopic("clawback_queued")],
        value: undefined,
        ledger: 205,
        contractId,
        id: "evt-clwque-legacy",
      } as unknown as StellarSdk.rpc.Api.EventResponse;

      const parsed = decodeContractEvent(rawEvent, contractId);

      expect(parsed).not.toBeNull();
      expect(parsed?.eventType).toBe(EventType.ClawbackQueued);
    });

    it("decodes CLWBCK (ClawbackExecuted) still maps to StreamClawback for backward compat", () => {
      const rawEvent = {
        topic: [symbolTopic("CLWBCK"), symbolTopic("7")],
        value: undefined,
        ledger: 206,
        contractId,
        id: "evt-clwbck-compat",
      } as unknown as StellarSdk.rpc.Api.EventResponse;

      const parsed = decodeContractEvent(rawEvent, contractId);

      expect(parsed).not.toBeNull();
      expect(parsed?.eventType).toBe(EventType.StreamClawback);
    });
  });
});
