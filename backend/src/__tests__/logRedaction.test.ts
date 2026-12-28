import { redactPii } from "../lib/logRedaction";

describe("redactPii", () => {
  it("redacts denylisted field names regardless of value shape", () => {
    const input = {
      email: "trader@example.com",
      phoneNumber: "+15551234567",
      driverIdNumber: "A1234567",
      password: "hunter2",
      note: "call me on my mobile",
    };

    const result = redactPii(input);

    expect(result.email).toBe("[REDACTED]");
    expect(result.phoneNumber).toBe("[REDACTED]");
    expect(result.driverIdNumber).toBe("[REDACTED]");
    expect(result.password).toBe("[REDACTED]");
    expect(result.note).toBe("call me on my mobile");
  });

  it("scrubs email/phone-shaped substrings embedded in free text", () => {
    const input = {
      message: "Dispute filed by trader (contact: jane.doe@example.com, +2348012345678) re trade #42",
    };

    const result = redactPii(input);

    expect(result.message).not.toMatch(/jane\.doe@example\.com/);
    expect(result.message).not.toMatch(/\+2348012345678/);
    expect(result.message).toContain("[REDACTED_EMAIL]");
    expect(result.message).toContain("[REDACTED_PHONE]");
    expect(result.message).toContain("trade #42");
  });

  it("recurses through nested objects and arrays", () => {
    const input = {
      trade: {
        id: "T-1",
        parties: [
          { role: "buyer", email: "buyer@example.com" },
          { role: "seller", email: "seller@example.com" },
        ],
      },
    };

    const result = redactPii(input) as typeof input;

    expect(result.trade.parties[0].email).toBe("[REDACTED]");
    expect(result.trade.parties[1].email).toBe("[REDACTED]");
    expect(result.trade.id).toBe("T-1");
  });

  it("does not redact ids, amounts, or Stellar addresses that merely contain digits", () => {
    const input = {
      tradeId: "550e8400-e29b-41d4-a716-446655440000",
      amount: 125000,
      ledgerSequence: 48213093,
      stellarAddress: "GABCDEFGH1234567890IJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOP",
    };

    const result = redactPii(input);

    expect(result).toEqual(input);
  });

  it("leaves null/undefined field values as-is instead of stamping REDACTED", () => {
    const input = { email: null, phone: undefined };
    const result = redactPii(input);
    expect(result.email).toBeNull();
    expect(result.phone).toBeUndefined();
  });

  it("redacts error messages but preserves stack/name for debuggability", () => {
    const err = new Error("failed webhook delivery to owner alice@example.com");
    const result = redactPii({ err }).err as Error;

    expect(result.message).toContain("[REDACTED_EMAIL]");
    expect(result.message).not.toContain("alice@example.com");
    expect(result.name).toBe("Error");
  });

  it("does not mutate the input object", () => {
    const input = { email: "test@example.com" };
    redactPii(input);
    expect(input.email).toBe("test@example.com");
  });

  it("handles circular references without throwing", () => {
    const input: Record<string, unknown> = { email: "test@example.com" };
    input.self = input;

    expect(() => redactPii(input)).not.toThrow();
    const result = redactPii(input) as Record<string, unknown>;
    expect(result.self).toBe("[CIRCULAR]");
  });

  it("passes representative full request-cycle payloads with PII fully absent", () => {
    // Representative of a real trade-dispute payload flowing through the app.
    const payload = {
      event: "dispute.filed",
      trade: {
        id: "T-9001",
        buyerAddress: "GBUYERADDRXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
        buyerContact: { email: "buyer@example.com", phone: "+14155552671" },
        sellerContact: { email: "seller@example.com", phone: "+442071838750" },
      },
      manifest: {
        driverName: "John Doe",
        driverIdNumber: "DL-99881",
        deliveryNotes: "Left with neighbour, they can be reached at 555-987-6543",
      },
    };

    const serialized = JSON.stringify(redactPii(payload));

    expect(serialized).not.toContain("buyer@example.com");
    expect(serialized).not.toContain("seller@example.com");
    expect(serialized).not.toContain("+14155552671");
    expect(serialized).not.toContain("+442071838750");
    expect(serialized).not.toContain("555-987-6543");
    expect(serialized).not.toContain("John Doe");
    expect(serialized).not.toContain("DL-99881");
    expect(serialized).toContain("T-9001");
  });
});

describe("redactPii — extended denylist (issue #43)", () => {
  it("redacts standalone address field", () => {
    const input = { address: "123 Main St, Lagos" };
    const result = redactPii(input);
    expect(result.address).toBe("[REDACTED]");
  });

  it("redacts postal address variants", () => {
    const fields = {
      mailingAddress: "456 Elm Rd",
      billingAddress: "789 Oak Ave",
      shippingAddress: "1 Trade Blvd",
      city: "Abuja",
      state: "FCT",
      country: "Nigeria",
      zipCode: "90001",
      postalCode: "12345",
      postCode: "SW1A",
    };
    const result = redactPii(fields);
    for (const key of Object.keys(fields)) {
      expect((result as Record<string, unknown>)[key]).toBe("[REDACTED]");
    }
  });

  it("redacts financial fields", () => {
    const fields = {
      bankAccount: "0012345678",
      accountNumber: "9876543210",
      routingNumber: "021000021",
      iban: "GB29NWBK60161331926819",
      bic: "NWBKGB2L",
      swiftCode: "CITIUS33",
    };
    const result = redactPii(fields);
    for (const key of Object.keys(fields)) {
      expect((result as Record<string, unknown>)[key]).toBe("[REDACTED]");
    }
  });

  it("redacts auth token fields", () => {
    const fields = {
      bearerToken: "eyJhbGciOiJIUzI1NiJ9.test",
      xApiKey: "sk-live-secret-key",
      csrfToken: "csrf_abc123",
    };
    const result = redactPii(fields);
    for (const key of Object.keys(fields)) {
      expect((result as Record<string, unknown>)[key]).toBe("[REDACTED]");
    }
  });

  it("redacts name and username", () => {
    const fields = {
      name: "Emeka Obi",
      username: "emeka_obi",
    };
    const result = redactPii(fields);
    expect(result.name).toBe("[REDACTED]");
    expect(result.username).toBe("[REDACTED]");
  });

  it("preserves non-PII fields alongside redacted ones", () => {
    const input = {
      tradeId: "T-9999",
      address: "1 Secret Lane",
      amount: 50000,
      city: "Lagos",
      status: "ACTIVE",
    };
    const result = redactPii(input);
    expect(result.tradeId).toBe("T-9999");
    expect(result.amount).toBe(50000);
    expect(result.status).toBe("ACTIVE");
    expect(result.address).toBe("[REDACTED]");
    expect(result.city).toBe("[REDACTED]");
  });
});

describe("redactPii — additional PII fields (issue #302)", () => {
  // Fixture enumerating every newly redacted denylisted field name.
  const NEW_DENYLISTED_FIELDS: Record<string, string> = {
    // Device identifiers (deviceContext)
    deviceId: "device-7f3a9c",
    deviceFingerprint: "fp_9c1e2b7d4a",
    deviceToken: "devtok_abc123",
    pushToken: "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]",
    advertisingId: "38400000-8cf0-11bd-b23e-10b96e40000d",
    idfa: "6D92078A-8246-4BA4-AE5B-76104861E7DC",
    androidId: "9774d56d682e549c",
    imei: "356938035643809",
    imsi: "310150123456789",
    macAddress: "00:1A:2B:3C:4D:5E",
    ipAddress: "203.0.113.42",
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
    // Phone numbers
    phone: "+14155552671",
    mobileNumber: "+2348012345678",
    contactPhone: "+442071838750",
    whatsappNumber: "+15551234567",
    // Webhook payload bodies and headers
    webhookPayload: '{"event":"transfer.completed","data":{"email":"x@example.com"}}',
    webhookBody: '{"event":"transfer.completed"}',
    rawBody: '{"event":"transfer.completed"}',
    payloadBody: '{"event":"transfer.completed"}',
    webhookHeaders: { "x-signature": "abc123", authorization: "Bearer token" },
    requestHeaders: { cookie: "session=abc" },
    headers: { "x-api-key": "test-api-key" },
    // Dispute note free text
    disputeNote: "Buyer says seller can be reached at jane.doe@example.com or +2348012345678",
    disputeNotes: "Call 555-987-6543 to resolve",
    resolutionNote: "Refund sent to alice@example.com",
  };

  it("redacts every newly denylisted field name", () => {
    const result = redactPii(NEW_DENYLISTED_FIELDS) as Record<string, unknown>;
    for (const key of Object.keys(NEW_DENYLISTED_FIELDS)) {
      expect(result[key]).toBe("[REDACTED]");
    }
  });

  it("redacts device context objects recursively", () => {
    const input = {
      deviceContext: {
        deviceId: "device-7f3a9c",
        platform: "ios",
        osVersion: "17.0",
        ipAddress: "203.0.113.42",
        pushToken: "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]",
        nested: [{ imei: "356938035643809", macAddress: "00:1A:2B:3C:4D:5E" }],
      },
    };

    const result = redactPii(input) as typeof input;
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain("device-7f3a9c");
    expect(serialized).not.toContain("203.0.113.42");
    expect(serialized).not.toContain("ExponentPushToken");
    expect(serialized).not.toContain("356938035643809");
    expect(serialized).not.toContain("00:1A:2B:3C:4D:5E");
    expect(result.deviceContext.platform).toBe("ios");
    expect(result.deviceContext.osVersion).toBe("17.0");
  });

  it("redacts webhook payload bodies and headers logged by inbound webhook routes", () => {
    const input = {
      route: "POST /webhooks/inbound",
      webhookPayload: {
        event: "transfer.completed",
        data: {
          amount: "100.00",
          sender: { email: "sender@example.com", phone: "+14155552671" },
          recipients: [{ email: "recipient@example.com", deviceId: "device-7f3a9c" }],
        },
      },
      webhookHeaders: {
        "x-signature": "abc123",
        authorization: "Bearer test-token",
        "content-type": "application/json",
      },
      status: 200,
    };

    const result = redactPii(input) as typeof input;
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain("sender@example.com");
    expect(serialized).not.toContain("recipient@example.com");
    expect(serialized).not.toContain("+14155552671");
    expect(serialized).not.toContain("device-7f3a9c");
    expect(serialized).not.toContain("abc123");
    expect(serialized).not.toContain("Bearer test-token");
    expect(result.route).toBe("POST /webhooks/inbound");
    expect(result.status).toBe(200);
  });

  it("scrubs emails and phones embedded in dispute note free text", () => {
    const input = {
      disputeId: "D-42",
      disputeNote: "Buyer says seller can be reached at jane.doe@example.com or +2348012345678",
      disputeNotes: ["Call 555-987-6543 to resolve", "Refund sent to alice@example.com"],
    };

    const result = redactPii(input) as typeof input;
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain("jane.doe@example.com");
    expect(serialized).not.toContain("+2348012345678");
    expect(serialized).not.toContain("555-987-6543");
    expect(serialized).not.toContain("alice@example.com");
    expect(result.disputeId).toBe("D-42");
  });

  it("redacts nested arrays of device and webhook objects", () => {
    const input = {
      events: [
        { webhookBody: '{"email":"a@example.com"}', deviceId: "device-1" },
        { webhookBody: '{"email":"b@example.com"}', deviceId: "device-2" },
      ],
    };

    const result = redactPii(input) as typeof input;
    expect(result.events[0].webhookBody).toBe("[REDACTED]");
    expect(result.events[0].deviceId).toBe("[REDACTED]");
    expect(result.events[1].webhookBody).toBe("[REDACTED]");
    expect(result.events[1].deviceId).toBe("[REDACTED]");
  });

  it("produces redacted output that the PII leak scanner does not flag", () => {
    const { scanForPiiLeaks } = require("../lib/piiLeakScanner");
    const input = {
      deviceContext: { deviceId: "device-7f3a9c", ipAddress: "203.0.113.42" },
      webhookPayload: { data: { email: "sender@example.com" } },
      disputeNote: "Reach me at jane.doe@example.com or +2348012345678",
    };

    const redactedLine = JSON.stringify(redactPii(input));
    const findings = scanForPiiLeaks(redactedLine);

    expect(findings).toEqual([]);
  });
});
