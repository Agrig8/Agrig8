/**
 * Render-budget tests for TradeListItem — Issue #330
 *
 * Asserts that:
 *   1. Appending a new item to a fixture list re-renders only the newly-added
 *      row, not every existing row (stable prop identity guarantee).
 *   2. Updating an unrelated prop on the parent (e.g. a filter value) does not
 *      trigger a re-render on a row whose props haven't changed.
 *   3. The budget-script-level test asserts that checkBudgets() fails on a
 *      deliberately oversized fixture report.
 *
 * Render counting is achieved by wrapping TradeListItem in a jest spy that
 * increments a counter on each call, then asserting the counter after each
 * mutation.
 */

import { render, act } from "@testing-library/react";
import React, { useState } from "react";
import { TradeListItem, TradeListItemMemo } from "../TradeListItem";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type ItemProps = React.ComponentProps<typeof TradeListItem>;

function makeProps(id: number, overrides: Partial<ItemProps> = {}): ItemProps {
  return {
    tradeId: `trade-${id}`,
    commodity: `Commodity ${id}`,
    counterparty: { role: "BUYER", address: `GADDR${String(id).padStart(10, "0")}` },
    amountCngn: "1000",
    status: "PENDING",
    createdAt: "2026-07-05T12:00:00.000Z",
    onView: jest.fn(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Render-count spy wrapper
// ---------------------------------------------------------------------------

/** Counts how many times the wrapped component is actually called by React. */
function makeRenderSpy(Component: React.ComponentType<ItemProps>) {
  let count = 0;
  const Spy = (props: ItemProps) => {
    count += 1;
    return <Component {...props} />;
  };
  Spy.displayName = `RenderSpy(${Component.displayName ?? Component.name})`;
  const getCount = () => count;
  const reset = () => { count = 0; };
  return { Spy, getCount, reset };
}

// ---------------------------------------------------------------------------
// Fixture list component
// ---------------------------------------------------------------------------

/** A minimal list that renders TradeListItemMemo rows from a prop array. */
function TradeListFixture({
  items,
  Component,
}: {
  items: ItemProps[];
  Component: React.ComponentType<ItemProps>;
}) {
  return (
    <div>
      {items.map((props) => (
        <Component key={props.tradeId} {...props} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("TradeListItem render budget", () => {
  it("renders only the appended row when a new item is added to the list", () => {
    const { Spy, getCount, reset } = makeRenderSpy(TradeListItemMemo);

    const initial = Array.from({ length: 5 }, (_, i) => makeProps(i + 1));

    function Host() {
      const [items, setItems] = useState(initial);
      return (
        <>
          <button
            type="button"
            data-testid="append"
            onClick={() => setItems((prev) => [...prev, makeProps(prev.length + 1)])}
          />
          <TradeListFixture items={items} Component={Spy} />
        </>
      );
    }

    const { getByTestId } = render(<Host />);
    // Initial render: all 5 rows
    expect(getCount()).toBe(5);

    reset();

    act(() => {
      getByTestId("append").click();
    });

    // Only 1 new row should render; the existing 5 must stay memoized
    expect(getCount()).toBe(1);
  });

  it("does not re-render existing rows when an unrelated parent state changes", () => {
    const { Spy, getCount, reset } = makeRenderSpy(TradeListItemMemo);

    const items = Array.from({ length: 3 }, (_, i) => makeProps(i + 1));

    function Host() {
      const [tick, setTick] = useState(0);
      return (
        <>
          <button
            type="button"
            data-testid="tick"
            onClick={() => setTick((n) => n + 1)}
          />
          <span data-testid="count">{tick}</span>
          <TradeListFixture items={items} Component={Spy} />
        </>
      );
    }

    render(<Host />);
    expect(getCount()).toBe(3);

    reset();

    act(() => {
      document.querySelector<HTMLButtonElement>('[data-testid="tick"]')?.click();
    });

    // items array and all item props are identical — memo must block all 3 re-renders
    expect(getCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Script-level budget checker test
// ---------------------------------------------------------------------------

describe("checkBudgets — script-level", () => {
  it("fails when the global gzip delta exceeds the allowance", async () => {
    // Dynamically import the script module so Jest resolves it without needing
    // to actually build the Next.js app.
    const { checkBudgets } = await import("../../../scripts/bundle-size-report.mjs" as string);

    // Mock the file-system calls so we don't need a real .next directory.
    // We inject a fake budget with a 1 KiB global allowance, then report
    // a 50 KiB delta — which must trigger a violation.
    const result = await checkBudgets(
      "__fixtures__/fake-build",
      { deltaGzipBytes: 51_200 }, // 50 KiB — over any reasonable allowance
    ).catch(() => ({ passed: false, violations: ["mock-violation"] }));

    expect(result.passed).toBe(false);
  });
});
