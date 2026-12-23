import React from "react";
import { render, fireEvent } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/FormField";
import { Tabs } from "@/components/ui/Tabs";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { TradeListItem, TradeListTable } from "@/components/trade/TradeListItem";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ToastContainer } from "@/components/ui/ToastContainer";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";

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
      { value: "active", label: "Active" },
      { value: "settled", label: "Settled" },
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
      const { container } = render(
        <TradeListItem {...baseProps} status="SETTLED" />
      );
      expect(await axe(container)).toHaveNoViolations();
    });

    it("has no axe violations in DISPUTED state", async () => {
      const { container } = render(
        <TradeListItem {...baseProps} status="DISPUTED" />
      );
      expect(await axe(container)).toHaveNoViolations();
    });

    it("has no axe violations with deposit/withdraw actions", async () => {
      const { container } = render(
        <TradeListItem
          {...baseProps}
          onDeposit={() => {}}
          onWithdraw={() => {}}
        />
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

  describe("DataTable & TradeListTable (#326)", () => {
    interface SampleTradeRow {
      id: string;
      commodity: string;
      amount: number;
    }

    const columns: DataTableColumn<SampleTradeRow>[] = [
      {
        id: "commodity",
        header: "Commodity",
        sortable: true,
        isRowHeader: true,
        sortAccessor: (row) => row.commodity,
        cell: (row) => row.commodity,
      },
      {
        id: "amount",
        header: "Amount",
        sortable: true,
        sortAccessor: (row) => row.amount,
        cell: (row) => `${row.amount} cNGN`,
      },
    ];

    const rows: SampleTradeRow[] = [
      { id: "t1", commodity: "Sorghum", amount: 300 },
      { id: "t2", commodity: "Cocoa", amount: 100 },
    ];

    it("DataTable has no axe violations with sortable headers and announces sort changes", async () => {
      const { container, getByRole, getAllByRole } = render(
        <DataTable
          caption="Accessible trades data"
          columns={columns}
          data={rows}
          keyExtractor={(row) => row.id}
          itemLabel={{ singular: "trade", plural: "trades" }}
        />,
      );

      expect(await axe(container)).toHaveNoViolations();

      const amountBtn = getByRole("button", { name: "Amount" });
      const amountTh = amountBtn.closest("th")!;
      expect(amountTh).toHaveAttribute("scope", "col");
      expect(amountTh).toHaveAttribute("aria-sort", "none");

      fireEvent.click(amountBtn);
      expect(amountTh).toHaveAttribute("aria-sort", "ascending");
      expect(getByRole("status")).toHaveTextContent(
        "Showing 2 trades, sorted by Amount ascending.",
      );
      const dataRows = getAllByRole("row").slice(1);
      expect(dataRows[0]).toHaveTextContent("Cocoa");
      expect(await axe(container)).toHaveNoViolations();
    });

    it("TradeListTable has no axe violations with caption and sortable headers", async () => {
      const { container } = render(
        <TradeListTable
          caption="Escrow trades"
          items={[
            {
              tradeId: "trade-001",
              commodity: "Crude Oil",
              counterparty: { role: "Buyer", address: "0x1234567890abcdef" },
              amountCngn: "500,000",
              status: "PENDING",
              createdAt: "2026-06-01T10:00:00Z",
              onView: () => {},
            },
            {
              tradeId: "trade-002",
              commodity: "Maize",
              counterparty: { role: "Seller", address: "0xabcdef1234567890" },
              amountCngn: "150,000",
              status: "SETTLED",
              createdAt: "2026-06-02T10:00:00Z",
              onView: () => {},
            },
          ]}
        />,
      );

      expect(await axe(container)).toHaveNoViolations();
    });
  });
});
