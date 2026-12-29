import React from "react";
import { render, fireEvent } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/FormField";
import { Tabs } from "@/components/ui/Tabs";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { TradeListItem } from "@/components/trade/TradeListItem";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ToastContainer } from "@/components/ui/ToastContainer";
import { DataTable, DataTableColumn, SortDirection } from "@/components/ui/DataTable";

jest.mock("@/hooks/useToast", () => ({
  useToast: () => ({
    toasts: [
      { id: "t1", message: "Trade submitted", type: "success" },
      { id: "t2", message: "Connection error", type: "error" },
    ],
    removeToast: jest.fn(),
  }),
}));

expect.extend(toHaveNoViolations);

// ── Shared DataTable fixture ──────────────────────────────────────────────────

interface SampleRow {
  id: string;
  name: string;
  amount: number;
  status: string;
}

const SAMPLE_ROWS: SampleRow[] = [
  { id: "r1", name: "Crude Oil", amount: 5000, status: "active" },
  { id: "r2", name: "Palm Oil",  amount: 2500, status: "pending" },
  { id: "r3", name: "Cocoa",     amount: 1000, status: "completed" },
];

const SAMPLE_COLUMNS: DataTableColumn<SampleRow>[] = [
  { key: "id",     label: "ID",     sortable: true },
  { key: "name",   label: "Name",   sortable: true },
  { key: "amount", label: "Amount", sortable: true },
  { key: "status", label: "Status", sortable: false },
];

function ControlledDataTable() {
  const [sortKey, setSortKey] = React.useState<string | undefined>(undefined);
  const [sortDirection, setSortDirection] = React.useState<SortDirection>("none");

  const sortedRows = React.useMemo(() => {
    if (!sortKey || sortDirection === "none") return SAMPLE_ROWS;
    return [...SAMPLE_ROWS].sort((a, b) => {
      const av = a[sortKey as keyof SampleRow];
      const bv = b[sortKey as keyof SampleRow];
      if (av < bv) return sortDirection === "ascending" ? -1 : 1;
      if (av > bv) return sortDirection === "ascending" ? 1 : -1;
      return 0;
    });
  }, [sortKey, sortDirection]);

  return (
    <DataTable
      caption="Sample commodity trades"
      columns={SAMPLE_COLUMNS}
      rows={sortedRows}
      keyExtractor={(r) => r.id}
      sortKey={sortKey}
      sortDirection={sortDirection}
      onSort={(key, dir) => { setSortKey(key); setSortDirection(dir); }}
      resultCount={sortedRows.length}
      resultNoun="trades"
      scrollLabel="Sample trades table"
    />
  );
}

// ── Existing tests ────────────────────────────────────────────────────────────

describe("Accessibility audit — WCAG 2.1 AA", () => {
  describe("Button", () => {
    it("primary variant has no axe violations", async () => {
      const { container } = render(<Button variant="primary">Submit</Button>);
      expect(await axe(container)).toHaveNoViolations();
    });

    it("secondary variant has no axe violations", async () => {
      const { container } = render(<Button variant="secondary">Cancel</Button>);
      expect(await axe(container)).toHaveNoViolations();
    });

    it("disabled state has no axe violations", async () => {
      const { container } = render(<Button disabled>Disabled</Button>);
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe("FormField", () => {
    it("has no axe violations with a valid input", async () => {
      const { container } = render(
        <FormField label="Email" name="email" required>
          <input type="email" />
        </FormField>
      );
      expect(await axe(container)).toHaveNoViolations();
    });

    it("has no axe violations in error state", async () => {
      const { container } = render(
        <FormField label="Email" name="email" error="Invalid email address">
          <input type="email" aria-invalid />
        </FormField>
      );
      expect(await axe(container)).toHaveNoViolations();
      const input = container.querySelector("input")!;
      const errorId = input.getAttribute("aria-describedby");
      expect(errorId).toBeTruthy();
      expect(document.getElementById(errorId!)).toHaveTextContent("Invalid email address");
    });

    it("has no axe violations with hint text", async () => {
      const { container } = render(
        <FormField label="Username" name="username" hint="Letters only">
          <input type="text" />
        </FormField>
      );
      expect(await axe(container)).toHaveNoViolations();
    });

    it("wires aria-describedby from input to error paragraph (#234)", () => {
      const { container } = render(
        <FormField label="Email" name="email" error="Invalid email address">
          <input type="email" />
        </FormField>
      );
      const input = container.querySelector("input")!;
      const errorEl = container.querySelector("[id$='-error']")!;
      expect(errorEl).not.toBeNull();
      expect(input.getAttribute("aria-describedby")).toContain(errorEl.id);
      expect(input.getAttribute("aria-invalid")).toBe("true");
    });
  });

  describe("ThemeToggle (#232)", () => {
    it("has no axe violations", async () => {
      const { container } = render(<ThemeToggle />);
      expect(await axe(container)).toHaveNoViolations();
    });

    it("renders a radiogroup with three labelled options", () => {
      const { getByRole, getAllByRole } = render(<ThemeToggle />);
      expect(getByRole("radiogroup", { name: /theme preference/i })).toBeInTheDocument();
      const radios = getAllByRole("radio");
      expect(radios).toHaveLength(3);
    });
  });

  describe("Tabs", () => {
    const items = [
      { value: "active",   label: "Active" },
      { value: "settled",  label: "Settled" },
      { value: "disputed", label: "Disputed" },
    ];

    it("underline variant has no axe violations", async () => {
      const { container } = render(
        <Tabs items={items} activeValue="active" onChange={() => {}} variant="underline" />
      );
      expect(await axe(container)).toHaveNoViolations();
    });

    it("bordered variant has no axe violations", async () => {
      const { container } = render(
        <Tabs items={items} activeValue="settled" onChange={() => {}} variant="bordered" />
      );
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe("Badge", () => {
    it("has no axe violations", async () => {
      const { container } = render(<Badge>New</Badge>);
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe("StatusBadge", () => {
    it("has no axe violations", async () => {
      const { container } = render(<StatusBadge status="pending" />);
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe("TradeListItem", () => {
    const baseProps = {
      tradeId: "trade-001",
      commodity: "Crude Oil",
      counterparty: { role: "Buyer", address: "0x1234567890abcdef" },
      amountCngn: "500,000",
      status: "PENDING" as const,
      createdAt: "2026-06-01T10:00:00Z",
      onView: () => {},
    };

    it("has no axe violations in PENDING state", async () => {
      const { container } = render(<TradeListItem {...baseProps} />);
      expect(await axe(container)).toHaveNoViolations();
    });

    it("has no axe violations in SETTLED state", async () => {
      const { container } = render(<TradeListItem {...baseProps} status="SETTLED" />);
      expect(await axe(container)).toHaveNoViolations();
    });

    it("has no axe violations in DISPUTED state", async () => {
      const { container } = render(<TradeListItem {...baseProps} status="DISPUTED" />);
      expect(await axe(container)).toHaveNoViolations();
    });

    it("has no axe violations with deposit/withdraw actions", async () => {
      const { container } = render(
        <TradeListItem {...baseProps} onDeposit={() => {}} onWithdraw={() => {}} />
      );
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe("ToastContainer (issue #211)", () => {
    it("has no axe violations with multiple toasts", async () => {
      const { container } = render(<ToastContainer />);
      expect(await axe(container)).toHaveNoViolations();
    });

    it("renders a polite aria-live region", () => {
      const { container } = render(<ToastContainer />);
      const liveRegion = container.querySelector("[aria-live='polite']");
      expect(liveRegion).not.toBeNull();
    });

    it("sets aria-atomic to false so individual toasts are announced separately", () => {
      const { container } = render(<ToastContainer />);
      const liveRegion = container.querySelector("[aria-live='polite']");
      expect(liveRegion?.getAttribute("aria-atomic")).toBe("false");
    });
  });

  // ── DataTable (issue #326) ──────────────────────────────────────────────────

  describe("DataTable (#326)", () => {
    it("has no axe violations in default state", async () => {
      const { container } = render(<ControlledDataTable />);
      expect(await axe(container)).toHaveNoViolations();
    });

    it("has no axe violations after sorting ascending", async () => {
      const { container, getByRole } = render(<ControlledDataTable />);
      const nameHeader = getByRole("columnheader", { name: /name/i });
      fireEvent.click(nameHeader);
      expect(await axe(container)).toHaveNoViolations();
    });

    it("has no axe violations after sorting descending", async () => {
      const { container, getByRole } = render(<ControlledDataTable />);
      const nameHeader = getByRole("columnheader", { name: /name/i });
      fireEvent.click(nameHeader); // ascending
      fireEvent.click(nameHeader); // descending
      expect(await axe(container)).toHaveNoViolations();
    });

    it("has no axe violations when rendered empty", async () => {
      const { container } = render(
        <DataTable
          caption="Empty trades table"
          columns={SAMPLE_COLUMNS}
          rows={[]}
          keyExtractor={(r) => r.id}
          resultCount={0}
          resultNoun="trades"
        />
      );
      expect(await axe(container)).toHaveNoViolations();
    });

    it("renders a visible caption element", () => {
      const { container } = render(<ControlledDataTable />);
      const caption = container.querySelector("caption");
      expect(caption).not.toBeNull();
      expect(caption?.textContent).toMatch(/sample commodity trades/i);
    });

    it("renders scope=col on every header cell", () => {
      const { container } = render(<ControlledDataTable />);
      const headers = container.querySelectorAll("th");
      expect(headers.length).toBe(SAMPLE_COLUMNS.length);
      headers.forEach((th) => {
        expect(th.getAttribute("scope")).toBe("col");
      });
    });

    it("sets aria-sort=none on unsorted sortable headers", () => {
      const { container } = render(<ControlledDataTable />);
      const sortableHeaders = Array.from(container.querySelectorAll("th[aria-sort]"));
      // 3 sortable columns should start at "none"; Status column is not sortable
      expect(sortableHeaders.length).toBe(3);
      sortableHeaders.forEach((th) => {
        expect(th.getAttribute("aria-sort")).toBe("none");
      });
    });

    it("updates aria-sort to ascending on first click", () => {
      const { getByRole } = render(<ControlledDataTable />);
      const nameHeader = getByRole("columnheader", { name: /name/i });
      expect(nameHeader.getAttribute("aria-sort")).toBe("none");
      fireEvent.click(nameHeader);
      expect(nameHeader.getAttribute("aria-sort")).toBe("ascending");
    });

    it("updates aria-sort to descending on second click of same column", () => {
      const { getByRole } = render(<ControlledDataTable />);
      const nameHeader = getByRole("columnheader", { name: /name/i });
      fireEvent.click(nameHeader);
      expect(nameHeader.getAttribute("aria-sort")).toBe("ascending");
      fireEvent.click(nameHeader);
      expect(nameHeader.getAttribute("aria-sort")).toBe("descending");
    });

    it("resets other headers to aria-sort=none when a new column is sorted", () => {
      const { getByRole } = render(<ControlledDataTable />);
      const nameHeader   = getByRole("columnheader", { name: /name/i });
      const amountHeader = getByRole("columnheader", { name: /amount/i });

      fireEvent.click(nameHeader);
      expect(nameHeader.getAttribute("aria-sort")).toBe("ascending");

      fireEvent.click(amountHeader);
      expect(amountHeader.getAttribute("aria-sort")).toBe("ascending");
      expect(nameHeader.getAttribute("aria-sort")).toBe("none");
    });

    it("triggers sort on Enter keydown", () => {
      const { getByRole } = render(<ControlledDataTable />);
      const idHeader = getByRole("columnheader", { name: /^id$/i });
      expect(idHeader.getAttribute("aria-sort")).toBe("none");
      fireEvent.keyDown(idHeader, { key: "Enter", code: "Enter" });
      expect(idHeader.getAttribute("aria-sort")).toBe("ascending");
    });

    it("triggers sort on Space keydown", () => {
      const { getByRole } = render(<ControlledDataTable />);
      const idHeader = getByRole("columnheader", { name: /^id$/i });
      fireEvent.keyDown(idHeader, { key: " ", code: "Space" });
      expect(idHeader.getAttribute("aria-sort")).toBe("ascending");
    });

    it("reorders rows after sort", () => {
      const { getAllByRole, getByRole } = render(<ControlledDataTable />);
      const nameHeader = getByRole("columnheader", { name: /name/i });

      // Before sort: original order
      const before = getAllByRole("row").slice(1).map((r) => r.cells[1].textContent);

      fireEvent.click(nameHeader); // ascending
      const afterAsc = getAllByRole("row").slice(1).map((r) => r.cells[1].textContent);
      const sorted = [...before].sort();
      expect(afterAsc).toEqual(sorted);

      fireEvent.click(nameHeader); // descending
      const afterDesc = getAllByRole("row").slice(1).map((r) => r.cells[1].textContent);
      expect(afterDesc).toEqual([...sorted].reverse());
    });

    it("announces result count via aria-live region", () => {
      const { container } = render(<ControlledDataTable />);
      const liveRegion = container.querySelector("[role='status'][aria-live='polite']");
      expect(liveRegion).not.toBeNull();
      expect(liveRegion?.textContent).toMatch(/3 trades/i);
    });

    it("live region is aria-atomic=true", () => {
      const { container } = render(<ControlledDataTable />);
      const liveRegion = container.querySelector("[role='status'][aria-live='polite']");
      expect(liveRegion?.getAttribute("aria-atomic")).toBe("true");
    });

    it("non-sortable column has no aria-sort attribute", () => {
      const { getByRole } = render(<ControlledDataTable />);
      const statusHeader = getByRole("columnheader", { name: /status/i });
      expect(statusHeader.hasAttribute("aria-sort")).toBe(false);
    });

    it("sortable headers are keyboard focusable (tabIndex=0)", () => {
      const { container } = render(<ControlledDataTable />);
      const sortableHeaders = Array.from(container.querySelectorAll("th[aria-sort]"));
      sortableHeaders.forEach((th) => {
        expect(th.getAttribute("tabindex")).toBe("0");
      });
    });

    it("scrollable wrapper has role=region and an aria-label", () => {
      const { container } = render(<ControlledDataTable />);
      const region = container.querySelector("[role='region']");
      expect(region).not.toBeNull();
      expect(region?.getAttribute("aria-label")).toBeTruthy();
    });

    it("captionHidden still renders caption in DOM for screen readers", () => {
      const { container } = render(
        <DataTable
          caption="Hidden caption test"
          captionHidden
          columns={SAMPLE_COLUMNS}
          rows={SAMPLE_ROWS}
          keyExtractor={(r) => r.id}
        />
      );
      const caption = container.querySelector("caption");
      expect(caption).not.toBeNull();
      expect(caption?.classList.contains("sr-only")).toBe(true);
    });
  });

  // ── DataTable with trades-specific shape (#326) ───────────────────────────

  describe("DataTable — trades shape (#326)", () => {
    interface TradeRow { tradeId: string; counterparty: string; amount: string; status: string; created: string; }

    const tradeCols: DataTableColumn<TradeRow>[] = [
      { key: "tradeId",      label: "ID",           sortable: true },
      { key: "counterparty", label: "Counterparty",  sortable: true },
      { key: "amount",       label: "Amount",        sortable: true },
      { key: "status",       label: "Status",        sortable: true },
      { key: "created",      label: "Created",       sortable: true },
    ];

    const tradeRows: TradeRow[] = [
      { tradeId: "tr-001", counterparty: "0xAbc…", amount: "500 cNGN", status: "pending",  created: "Jan 1, 2026" },
      { tradeId: "tr-002", counterparty: "0xDef…", amount: "1200 cNGN", status: "active",   created: "Feb 3, 2026" },
    ];

    it("trades-shape table has no axe violations", async () => {
      const { container } = render(
        <DataTable
          caption="Trades — all statuses"
          captionHidden
          columns={tradeCols}
          rows={tradeRows}
          keyExtractor={(r) => r.tradeId}
          resultNoun="trades"
        />
      );
      expect(await axe(container)).toHaveNoViolations();
    });

    it("trades-shape table exposes 5 scoped column headers", () => {
      const { container } = render(
        <DataTable
          caption="Trades — all statuses"
          captionHidden
          columns={tradeCols}
          rows={tradeRows}
          keyExtractor={(r) => r.tradeId}
        />
      );
      const headers = container.querySelectorAll("th[scope='col']");
      expect(headers.length).toBe(5);
    });
  });

  // ── DataTable with streams-specific shape (#326) ──────────────────────────

  describe("DataTable — streams shape (#326)", () => {
    interface StreamRow { streamId: string; recipient: string; totalVested: string; claimed: string; status: string; createdAt: string; }

    const streamCols: DataTableColumn<StreamRow>[] = [
      { key: "streamId",    label: "Stream ID",    sortable: true },
      { key: "recipient",   label: "Recipient",    sortable: true },
      { key: "totalVested", label: "Total Vested", sortable: true },
      { key: "claimed",     label: "Claimed",      sortable: true },
      { key: "status",      label: "Status",       sortable: true },
      { key: "createdAt",   label: "Created",      sortable: true },
    ];

    const streamRows: StreamRow[] = [
      { streamId: "s-001", recipient: "0xAbc…", totalVested: "10,000 cNGN", claimed: "2,500 cNGN", status: "active",    createdAt: "Oct 1, 2026" },
      { streamId: "s-002", recipient: "0xDef…", totalVested: "50,000 cNGN", claimed: "50,000 cNGN", status: "completed", createdAt: "Sep 15, 2026" },
    ];

    it("streams-shape table has no axe violations", async () => {
      const { container } = render(
        <DataTable
          caption="Vested token streams"
          captionHidden
          columns={streamCols}
          rows={streamRows}
          keyExtractor={(r) => r.streamId}
          resultNoun="streams"
        />
      );
      expect(await axe(container)).toHaveNoViolations();
    });

    it("streams-shape table exposes 6 scoped column headers", () => {
      const { container } = render(
        <DataTable
          caption="Vested token streams"
          captionHidden
          columns={streamCols}
          rows={streamRows}
          keyExtractor={(r) => r.streamId}
        />
      );
      const headers = container.querySelectorAll("th[scope='col']");
      expect(headers.length).toBe(6);
    });

    it("streams table announces result count in live region", () => {
      const { container } = render(
        <DataTable
          caption="Vested token streams"
          captionHidden
          columns={streamCols}
          rows={streamRows}
          keyExtractor={(r) => r.streamId}
          resultCount={2}
          resultNoun="streams"
        />
      );
      const liveRegion = container.querySelector("[role='status'][aria-live='polite']");
      expect(liveRegion?.textContent).toMatch(/2 streams/i);
    });
  });
});
