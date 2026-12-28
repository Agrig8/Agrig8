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
import {
  ReputationHistoryChart,
  ReputationPercentileBadges,
} from "@/components/organisms";
import {
  reputationCohortFixture,
  reputationHistoryEmptyFixture,
  reputationHistoryFixture,
} from "@/lib/storyFixtures";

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

  describe("ReputationHistoryChart (issue #320)", () => {
    it("has no axe violations with score history fixtures", async () => {
      const { container } = render(
        <ReputationHistoryChart points={reputationHistoryFixture} />,
      );
      expect(await axe(container)).toHaveNoViolations();
    });

    it("has no axe violations in the empty state", async () => {
      const { container } = render(
        <ReputationHistoryChart points={reputationHistoryEmptyFixture} />,
      );
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe("ReputationPercentileBadges (issue #320)", () => {
    it("has no axe violations with cohort fixture", async () => {
      const { container } = render(
        <ReputationPercentileBadges cohort={reputationCohortFixture} />,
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

  describe("CommandPalette (#315)", () => {
    beforeEach(() => {
      mockPush.mockClear();
    });

    it("has no axe violations when open", async () => {
      const { container } = render(<CommandPalette defaultOpen />);
      expect(await axe(container)).toHaveNoViolations();
    });

    it("supports keyboard-only open, navigation, activation, and focus restoration", () => {
      const { getByRole, getAllByRole, queryByRole } = render(
        <div>
          <button type="button">Launcher</button>
          <CommandPalette />
        </div>,
      );

      const launcher = getByRole("button", { name: "Launcher" });
      launcher.focus();

      fireEvent.keyDown(document, { key: "k", ctrlKey: true });
      const dialog = getByRole("dialog", { name: /command palette/i });
      const combobox = getByRole("combobox");
      expect(dialog).toBeInTheDocument();
      expect(combobox).toHaveFocus();

      const options = getAllByRole("option");
      fireEvent.keyDown(combobox, { key: "ArrowDown" });
      expect(combobox).toHaveAttribute("aria-activedescendant", options[1].id);
      expect(options[1]).toHaveAttribute("aria-selected", "true");

      fireEvent.keyDown(document, { key: "Escape" });
      expect(queryByRole("dialog")).not.toBeInTheDocument();
      expect(launcher).toHaveFocus();

      fireEvent.keyDown(document, { key: "k", metaKey: true });
      const reopenedCombobox = getByRole("combobox");
      fireEvent.change(reopenedCombobox, { target: { value: "vault" } });
      fireEvent.keyDown(reopenedCombobox, { key: "Enter" });
      expect(mockPush).toHaveBeenCalledWith("/vault");
    });
  });
});
