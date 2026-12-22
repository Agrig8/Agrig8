/**
 * Verifies that createTradeInputSchema accepts every "valid" fixture and
 * rejects every "invalid" fixture from backend-parity.fixtures.json.
 *
 * The same JSON is consumed by the backend's parity tests so frontend and
 * backend can't silently diverge.
 */
import { createTradeInputSchema } from "../trade";
import fixtures from "./backend-parity.fixtures.json";

describe("createTradeInputSchema — shared backend-parity fixtures", () => {
  for (const fixture of fixtures.createTrade.valid) {
    it(`accepts: ${fixture.label}`, () => {
      const result = createTradeInputSchema.safeParse(fixture.payload);
      expect(result.success).toBe(true);
    });
  }

  for (const fixture of fixtures.createTrade.invalid) {
    it(`rejects: ${fixture.label}`, () => {
      const result = createTradeInputSchema.safeParse(fixture.payload);
      expect(result.success).toBe(false);
    });
  }
});
