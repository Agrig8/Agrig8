import { createTradePayloadSchema, updateTradePayloadSchema } from "../trade.validators";

const VALID_SELLER = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN";
const VALID_BUYER = "GBVVJJWZJ4TLVB7EUJ4CZUPIFIXIKPFQPQWQFPZABN4QHXOCUQHSXBF";

describe("createTradePayloadSchema", () => {
  it("accepts a valid payload", async () => {
    const result = await createTradePayloadSchema.safeParseAsync({
      sellerAddress: VALID_SELLER,
      buyerAddress: VALID_BUYER,
      amountUsdc: "100.0000000",
      currency: "USDC",
      buyerLossBps: 5000,
      sellerLossBps: 5000,
    });
    expect(result.success).toBe(true);
  });

  it("rejects bad amount format", async () => {
    const result = await createTradePayloadSchema.safeParseAsync({
      sellerAddress: VALID_SELLER,
      amountUsdc: "not-a-number",
    });
    expect(result.success).toBe(false);
  });

  it("rejects invalid loss ratio sum", async () => {
    const result = await createTradePayloadSchema.safeParseAsync({
      sellerAddress: VALID_SELLER,
      amountUsdc: "10.0",
      buyerLossBps: 3000,
      sellerLossBps: 3000,
    });
    expect(result.success).toBe(false);
  });

  it("rejects oversized display name", async () => {
    const result = await createTradePayloadSchema.safeParseAsync({
      sellerAddress: VALID_SELLER,
      amountUsdc: "10.0",
      displayName: "a".repeat(50),
    });
    expect(result.success).toBe(false);
  });
});

describe("updateTradePayloadSchema", () => {
  it("accepts a partial update", async () => {
    const result = await updateTradePayloadSchema.safeParseAsync({
      description: "Updated description",
    });
    expect(result.success).toBe(true);
  });

  it("rejects unknown currency", async () => {
    const result = await updateTradePayloadSchema.safeParseAsync({
      currency: "",
    });
    expect(result.success).toBe(false);
  });
});
