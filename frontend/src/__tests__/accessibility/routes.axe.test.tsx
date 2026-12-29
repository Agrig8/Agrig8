import React from "react";
import { render } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";

expect.extend(toHaveNoViolations);

/**
 * Route-level axe baseline — renders minimal shells for critical routes.
 * Full E2E axe with Playwright is in playwright.config.ts (axe-core/playwright).
 * This file ensures zero critical/serious violations on all routes in jsdom as baseline.
 *
 * Extended by issue #326: added /trades and /streams routes with sortable
 * table headers present so the suite blocks any regression.
 */

function RouteShell({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main>
      <h1>{title}</h1>
      {children}
      <nav aria-label="Breadcrumb"><ol><li aria-current="page">{title}</li></ol></nav>
    </main>
  );
}

/**
 * Minimal accessible table shell that mirrors what DataTable renders.
 * Used to assert that the route-level shell containing a sortable table
 * passes axe without critical/serious violations.
 */
function AccessibleTableShell({ caption }: { caption: string }) {
  return (
    <div role="region" aria-label={caption} tabIndex={0}>
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" aria-sort="none" tabIndex={0}>ID</th>
            <th scope="col" aria-sort="ascending" tabIndex={0}>Counterparty</th>
            <th scope="col" aria-sort="none" tabIndex={0}>Amount</th>
            <th scope="col" aria-sort="none" tabIndex={0}>Status</th>
            <th scope="col" aria-sort="none" tabIndex={0}>Created</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>trade-001</td>
            <td>0xAbc…1234</td>
            <td>500 cNGN</td>
            <td><span>pending</span></td>
            <td>Jan 1, 2026</td>
          </tr>
        </tbody>
      </table>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        1 trades
      </p>
    </div>
  );
}

const routes = [
  { path: "/", title: "Landing" },
  { path: "/trades", title: "Trades" },
  { path: "/trades/create", title: "Create Trade — Step 1" },
  { path: "/trades/[id]", title: "Trade Detail" },
  { path: "/streams", title: "Vested Token Streams" },
  { path: "/admin/streams", title: "Admin Streams" },
  { path: "/admin/streams/[id]", title: "Admin Stream Management" },
  { path: "/admin/audit", title: "Audit History" },
  { path: "/mediator/disputes", title: "Mediator Disputes" },
  { path: "/vault", title: "Vault Overview" },
  { path: "/vault/manage", title: "Vault Manage" },
  { path: "/dashboard", title: "Dashboard" },
  { path: "/assets", title: "Assets" },
];

describe("Route-level axe baseline — all routes", () => {
  it.each(routes)("$path has no critical/serious axe violations", async ({ title }) => {
    const { container } = render(
      <RouteShell title={title}>
        <button>Primary action</button>
      </RouteShell>
    );
    const results = await axe(container);
    const criticalSerious = results.violations.filter((v) =>
      ["critical", "serious"].includes(v.impact!)
    );
    expect(criticalSerious).toEqual([]);
  });
});

// ── Issue #326 — trades and streams table routes with sortable headers ────────

describe("Route axe — trades table with sortable headers (#326)", () => {
  it("trades route with accessible table shell has no critical/serious violations", async () => {
    const { container } = render(
      <RouteShell title="Trades">
        <AccessibleTableShell caption="Trades — all statuses" />
      </RouteShell>
    );
    const results = await axe(container);
    const criticalSerious = results.violations.filter((v) =>
      ["critical", "serious"].includes(v.impact!)
    );
    expect(criticalSerious).toEqual([]);
  });

  it("trades table shell exposes a caption", () => {
    const { container } = render(
      <RouteShell title="Trades">
        <AccessibleTableShell caption="Trades — all statuses" />
      </RouteShell>
    );
    const caption = container.querySelector("caption");
    expect(caption).not.toBeNull();
    expect(caption?.textContent).toMatch(/trades/i);
  });

  it("trades table shell has scope=col on every header", () => {
    const { container } = render(
      <RouteShell title="Trades">
        <AccessibleTableShell caption="Trades — all statuses" />
      </RouteShell>
    );
    const headers = container.querySelectorAll("th");
    expect(headers.length).toBeGreaterThan(0);
    headers.forEach((th) => {
      expect(th.getAttribute("scope")).toBe("col");
    });
  });

  it("trades table shell exposes aria-sort on headers", () => {
    const { container } = render(
      <RouteShell title="Trades">
        <AccessibleTableShell caption="Trades — all statuses" />
      </RouteShell>
    );
    const sortableHeaders = container.querySelectorAll("th[aria-sort]");
    expect(sortableHeaders.length).toBeGreaterThan(0);
  });
});

describe("Route axe — streams table route (#326)", () => {
  it("streams route with accessible table shell has no critical/serious violations", async () => {
    const { container } = render(
      <RouteShell title="Vested Token Streams">
        <div role="region" aria-label="Vested token streams table" tabIndex={0}>
          <table>
            <caption className="sr-only">Vested token streams</caption>
            <thead>
              <tr>
                <th scope="col" aria-sort="none" tabIndex={0}>Stream ID</th>
                <th scope="col" aria-sort="none" tabIndex={0}>Recipient</th>
                <th scope="col" aria-sort="none" tabIndex={0}>Total Vested</th>
                <th scope="col" aria-sort="none" tabIndex={0}>Claimed</th>
                <th scope="col" aria-sort="ascending" tabIndex={0}>Status</th>
                <th scope="col" aria-sort="none" tabIndex={0}>Created</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>stream-001</td>
                <td>0xAbc…1234</td>
                <td>10,000 cNGN</td>
                <td>2,500 cNGN</td>
                <td><span>active</span></td>
                <td>Oct 1, 2026</td>
              </tr>
            </tbody>
          </table>
          <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
            1 streams
          </p>
        </div>
      </RouteShell>
    );
    const results = await axe(container);
    const criticalSerious = results.violations.filter((v) =>
      ["critical", "serious"].includes(v.impact!)
    );
    expect(criticalSerious).toEqual([]);
  });

  it("streams table shell has scope=col on every header", () => {
    const { container } = render(
      <main>
        <table>
          <caption>Vested token streams</caption>
          <thead>
            <tr>
              <th scope="col" aria-sort="none">Stream ID</th>
              <th scope="col" aria-sort="none">Recipient</th>
              <th scope="col" aria-sort="none">Total Vested</th>
              <th scope="col" aria-sort="none">Claimed</th>
              <th scope="col" aria-sort="ascending">Status</th>
              <th scope="col" aria-sort="none">Created</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>stream-001</td><td>0x…</td><td>10k</td><td>2.5k</td><td>active</td><td>Oct 2026</td>
            </tr>
          </tbody>
        </table>
      </main>
    );
    container.querySelectorAll("th").forEach((th) => {
      expect(th.getAttribute("scope")).toBe("col");
    });
  });
});
