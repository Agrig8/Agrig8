/**
 * Tests for AuditTimeline — Issue #319
 *
 * Covers:
 *  - Rendering a 1,000-event fixture with a bounded DOM node count.
 *  - Scroll-end triggering exactly one additional cursor page fetch.
 *  - Grouped day-header rows appearing in the rendered output.
 *  - Helpers: buildVirtualRows, summariseByDay.
 */

import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AuditTimeline,
  buildVirtualRows,
  summariseByDay,
  AUDIT_TIMELINE_ROW_HEIGHT,
  AUDIT_TIMELINE_PAGE_LIMIT,
} from "../AuditTimeline";
import type { AdminAuditEntry, AdminAuditCursorResponse } from "@/lib/api";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeEntry(id: number, dayOffset = 0): AdminAuditEntry {
  const d = new Date("2026-07-05T12:00:00.000Z");
  d.setDate(d.getDate() + dayOffset);
  return {
    id,
    action: "TREASURY_WITHDRAW",
    actorAddress: `GADMIN${String(id).padStart(6, "0")}`,
    targetReference: null,
    note: null,
    createdAt: d.toISOString(),
  };
}

/** Build a fixture of `count` entries spread across multiple days. */
function makeFixture(count: number): AdminAuditEntry[] {
  return Array.from({ length: count }, (_, i) =>
    makeEntry(i + 1, Math.floor(i / 10)),
  );
}

function makeCursorPage(
  entries: AdminAuditEntry[],
  nextCursor: string | null = null,
): AdminAuditCursorResponse {
  return {
    items: entries,
    pageInfo: {
      nextCursor,
      hasNextPage: nextCursor !== null,
      limit: AUDIT_TIMELINE_PAGE_LIMIT,
    },
  };
}

// ---------------------------------------------------------------------------
// Helper: buildVirtualRows
// ---------------------------------------------------------------------------

describe("buildVirtualRows", () => {
  it("inserts a header row whenever the ISO date changes", () => {
    const entries = [
      makeEntry(1, 0),
      makeEntry(2, 0),
      makeEntry(3, 1), // new day
    ];
    const rows = buildVirtualRows(entries);
    const headers = rows.filter((r) => r.kind === "header");
    const entryRows = rows.filter((r) => r.kind === "entry");
    expect(headers).toHaveLength(2); // two distinct dates
    expect(entryRows).toHaveLength(3);
  });

  it("produces one header row when all entries share the same date", () => {
    const entries = Array.from({ length: 5 }, (_, i) => makeEntry(i + 1, 0));
    const rows = buildVirtualRows(entries);
    expect(rows.filter((r) => r.kind === "header")).toHaveLength(1);
    expect(rows.filter((r) => r.kind === "entry")).toHaveLength(5);
  });

  it("sets summaryCount correctly per day header", () => {
    const entries = [
      makeEntry(1, 0),
      makeEntry(2, 0),
      makeEntry(3, 0),
      makeEntry(4, 1),
    ];
    const rows = buildVirtualRows(entries);
    const headers = rows.filter((r) => r.kind === "header");
    expect(headers[0].kind === "header" && headers[0].summaryCount).toBe(3);
    expect(headers[1].kind === "header" && headers[1].summaryCount).toBe(1);
  });

  it("returns an empty array for an empty input", () => {
    expect(buildVirtualRows([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Helper: summariseByDay
// ---------------------------------------------------------------------------

describe("summariseByDay", () => {
  it("counts entries per ISO day", () => {
    const entries = [makeEntry(1, 0), makeEntry(2, 0), makeEntry(3, 1)];
    const summary = summariseByDay(entries);
    expect(summary).toHaveLength(2);
    const day0 = summary.find((s) => s.count === 2);
    const day1 = summary.find((s) => s.count === 1);
    expect(day0).toBeDefined();
    expect(day1).toBeDefined();
  });

  it("returns an empty array for no entries", () => {
    expect(summariseByDay([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Component: 1,000-event fixture with bounded DOM node count
// ---------------------------------------------------------------------------

describe("AuditTimeline — 1,000-event fixture", () => {
  it("renders with a bounded number of DOM row elements regardless of fixture size", async () => {
    const fixture = makeFixture(1000);
    // fetchPage returns all 1 000 entries in one shot (no next page) to focus
    // this test on the DOM-node bound, not pagination logic.
    const fetchPage = jest.fn().mockResolvedValue(makeCursorPage(fixture));

    const { container } = render(
      <AuditTimeline fetchPage={fetchPage} maxHeight={600} />,
    );

    // Wait for first render to complete
    await waitFor(() => {
      expect(screen.getByTestId("audit-timeline")).toBeInTheDocument();
    });

    // Count rendered row elements — should be far fewer than 1 000
    const rowElements = container.querySelectorAll('[role="row"]');
    expect(rowElements.length).toBeGreaterThan(0);
    // Virtualization means we render at most ~20 rows at any given time
    // (visible viewport / row height + overscan). With maxHeight=600 and
    // rowHeight=120 that is at most (600/120 + overscan*2) ≈ 15 rows.
    // We allow a generous upper bound here to avoid test brittleness across
    // different overscan / layout configurations while still asserting the
    // bound is not unbounded.
    expect(rowElements.length).toBeLessThan(50);
  });

  it("exposes aria-rowcount on the grid matching the number of virtual rows", async () => {
    const fixture = makeFixture(1000);
    const fetchPage = jest.fn().mockResolvedValue(makeCursorPage(fixture));

    render(<AuditTimeline fetchPage={fetchPage} maxHeight={600} />);

    await waitFor(() => {
      const grid = screen.getByRole("grid");
      // virtual rows = entries + day-header rows
      const expectedRowCount = buildVirtualRows(fixture).length;
      expect(Number(grid.getAttribute("aria-rowcount"))).toBe(expectedRowCount);
    });
  });
});

// ---------------------------------------------------------------------------
// Component: scroll-end triggers exactly one additional cursor page fetch
// ---------------------------------------------------------------------------

describe("AuditTimeline — cursor pagination", () => {
  it("fetches only the first page on mount", async () => {
    const page1 = makeFixture(AUDIT_TIMELINE_PAGE_LIMIT);
    const fetchPage = jest.fn().mockResolvedValue(makeCursorPage(page1, "cursor-2"));

    render(<AuditTimeline fetchPage={fetchPage} />);

    await waitFor(() => screen.getByTestId("audit-timeline"));
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(fetchPage).toHaveBeenCalledWith(null, AUDIT_TIMELINE_PAGE_LIMIT);
  });

  it("fetches the next page once when onScrollEnd is triggered", async () => {
    const page1 = makeFixture(AUDIT_TIMELINE_PAGE_LIMIT);
    const page2 = makeFixture(AUDIT_TIMELINE_PAGE_LIMIT).map((e) => ({
      ...e,
      id: e.id + AUDIT_TIMELINE_PAGE_LIMIT,
    }));

    const fetchPage = jest
      .fn()
      .mockResolvedValueOnce(makeCursorPage(page1, "cursor-2"))
      .mockResolvedValueOnce(makeCursorPage(page2, null));

    const onPageFetched = jest.fn();

    render(
      <AuditTimeline fetchPage={fetchPage} onPageFetched={onPageFetched} />,
    );

    await waitFor(() => screen.getByTestId("audit-timeline"));
    expect(fetchPage).toHaveBeenCalledTimes(1);

    // Simulate scroll-end by calling the scroll handler directly via the
    // scroll event on the virtualized list container.
    const scrollContainer = document.querySelector('[data-testid="audit-timeline"] [role="list"]');
    if (scrollContainer) {
      act(() => {
        Object.defineProperty(scrollContainer, "scrollTop", { value: 10000, configurable: true });
        Object.defineProperty(scrollContainer, "scrollHeight", { value: 10200, configurable: true });
        Object.defineProperty(scrollContainer, "clientHeight", { value: 600, configurable: true });
        scrollContainer.dispatchEvent(new Event("scroll"));
      });
    }

    await waitFor(() => {
      expect(fetchPage).toHaveBeenCalledTimes(2);
    });

    expect(fetchPage).toHaveBeenNthCalledWith(2, "cursor-2", AUDIT_TIMELINE_PAGE_LIMIT);
    expect(onPageFetched).toHaveBeenCalledTimes(2);
  });

  it("does not re-fetch the same cursor page on a second scroll-end", async () => {
    const page1 = makeFixture(AUDIT_TIMELINE_PAGE_LIMIT);
    const page2 = makeFixture(5).map((e) => ({
      ...e,
      id: e.id + AUDIT_TIMELINE_PAGE_LIMIT,
    }));

    const fetchPage = jest
      .fn()
      .mockResolvedValueOnce(makeCursorPage(page1, "cursor-2"))
      .mockResolvedValueOnce(makeCursorPage(page2, null));

    render(<AuditTimeline fetchPage={fetchPage} />);

    await waitFor(() => screen.getByTestId("audit-timeline"));

    // Fire scroll-end twice — second fire should be a no-op
    const scrollContainer = document.querySelector('[role="list"]');
    if (scrollContainer) {
      for (let i = 0; i < 2; i++) {
        act(() => {
          Object.defineProperty(scrollContainer, "scrollTop", { value: 10000, configurable: true });
          Object.defineProperty(scrollContainer, "scrollHeight", { value: 10200, configurable: true });
          Object.defineProperty(scrollContainer, "clientHeight", { value: 600, configurable: true });
          scrollContainer.dispatchEvent(new Event("scroll"));
        });
      }
    }

    await waitFor(() => {
      expect(fetchPage).toHaveBeenCalledTimes(2);
    });
    // The same cursor must not be fetched twice
    const cursors = fetchPage.mock.calls.map((c) => c[0]);
    expect(new Set(cursors).size).toBe(cursors.length);
  });
});

// ---------------------------------------------------------------------------
// Component: grouped day headers appear in rendered output
// ---------------------------------------------------------------------------

describe("AuditTimeline — day group headers", () => {
  it("renders day-header rows for each distinct date in the loaded entries", async () => {
    // 3 entries across 2 different days
    const entries = [makeEntry(1, 0), makeEntry(2, 0), makeEntry(3, 1)];
    const fetchPage = jest.fn().mockResolvedValue(makeCursorPage(entries));

    render(<AuditTimeline fetchPage={fetchPage} />);

    await waitFor(() => screen.getByTestId("audit-timeline"));

    // Headers show "N events" summary
    const twoEventsLabels = screen.getAllByText(/2 events/i);
    expect(twoEventsLabels.length).toBeGreaterThan(0);
    const oneEventLabels = screen.getAllByText(/1 event/i);
    expect(oneEventLabels.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Component: empty state
// ---------------------------------------------------------------------------

describe("AuditTimeline — empty state", () => {
  it("shows an empty state message when the first page returns no items", async () => {
    const fetchPage = jest.fn().mockResolvedValue(makeCursorPage([]));

    render(<AuditTimeline fetchPage={fetchPage} />);

    await waitFor(() => {
      expect(screen.getByText(/no audit events recorded yet/i)).toBeInTheDocument();
    });
  });
});
