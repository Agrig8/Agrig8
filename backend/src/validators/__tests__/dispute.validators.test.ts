import { initiateDisputePayloadSchema } from "../dispute.validators";

describe("initiateDisputePayloadSchema", () => {
  it("accepts a valid payload with categoryId", async () => {
    const result = await initiateDisputePayloadSchema.safeParseAsync({
      reason: "Goods were damaged on delivery",
      categoryId: 1,
    });
    expect(result.success).toBe(true);
  });

  it("accepts a valid payload with category string", async () => {
    const result = await initiateDisputePayloadSchema.safeParseAsync({
      reason: "Goods were damaged on delivery",
      category: "quality",
    });
    expect(result.success).toBe(true);
  });

  it("rejects when neither category nor categoryId is provided", async () => {
    const result = await initiateDisputePayloadSchema.safeParseAsync({
      reason: "Goods were damaged on delivery",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((i) => i.path.join("."));
      expect(paths).toContain("category");
    }
  });

  it("rejects reason shorter than 10 chars", async () => {
    const result = await initiateDisputePayloadSchema.safeParseAsync({
      reason: "short",
      categoryId: 1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects oversized display name", async () => {
    const result = await initiateDisputePayloadSchema.safeParseAsync({
      reason: "Valid reason here",
      category: "quality",
      displayName: "x".repeat(50),
    });
    expect(result.success).toBe(false);
  });

  it("rejects negative categoryId", async () => {
    const result = await initiateDisputePayloadSchema.safeParseAsync({
      reason: "Valid reason here",
      categoryId: -1,
    });
    expect(result.success).toBe(false);
  });
});
