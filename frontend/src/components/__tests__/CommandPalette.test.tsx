import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandPalette } from "@/components/CommandPalette";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/hooks/useTheme";
import { useLocale } from "@/hooks/useLocale";
import { api } from "@/lib/api";

jest.mock("next/navigation", () => ({
  useRouter: jest.fn(),
}));

jest.mock("@/hooks/useAuth", () => ({
  useAuth: jest.fn(),
}));

jest.mock("@/hooks/useTheme", () => ({
  useTheme: jest.fn(),
}));

jest.mock("@/hooks/useLocale", () => ({
  useLocale: jest.fn(),
}));

jest.mock("@/lib/api", () => ({
  api: {
    search: {
      query: jest.fn(),
    },
  },
}));

const mockPush = jest.fn();
const mockConnectWallet = jest.fn().mockResolvedValue(undefined);
const mockSetTheme = jest.fn();
const mockSetLocale = jest.fn();

const mockUseRouter = useRouter as jest.MockedFunction<typeof useRouter>;
const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;
const mockUseTheme = useTheme as jest.MockedFunction<typeof useTheme>;
const mockUseLocale = useLocale as jest.MockedFunction<typeof useLocale>;
const mockSearch = api.search.query as jest.MockedFunction<typeof api.search.query>;

beforeEach(() => {
  jest.clearAllMocks();
  mockUseRouter.mockReturnValue({
    push: mockPush,
  } as unknown as ReturnType<typeof useRouter>);
  mockUseAuth.mockReturnValue({
    token: "test-token",
    address: null,
    shortAddress: null,
    isAuthenticated: true,
    isWalletConnected: false,
    isWalletDetected: true,
    isLoading: false,
    error: null,
    connectWallet: mockConnectWallet,
    authenticate: jest.fn(),
    logout: jest.fn(),
    refreshAuth: jest.fn(),
  });
  mockUseTheme.mockReturnValue({
    resolvedTheme: "dark",
    themePreference: "dark",
    setTheme: mockSetTheme,
  });
  mockUseLocale.mockReturnValue({
    locale: "en-NG",
    setLocale: mockSetLocale,
    supportedLocales: ["en-NG", "pcm", "en-US", "pseudo"],
  });
  mockSearch.mockResolvedValue({
    trades: [{ id: "trade-42", title: "Maize Escrow #42", subtitle: "FUNDED" }],
    users: [],
    contracts: [],
  });
});

function pressCmdK() {
  fireEvent.keyDown(document, { key: "k", metaKey: true });
}

function pressCtrlK() {
  fireEvent.keyDown(document, { key: "k", ctrlKey: true });
}

function pressEscape() {
  fireEvent.keyDown(document, { key: "Escape" });
}

describe("CommandPalette", () => {
  it("is closed by default and opens on Cmd+K and Ctrl+K", () => {
    render(<CommandPalette />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    pressCmdK();
    expect(screen.getByRole("dialog", { name: /command palette/i })).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveFocus();

    pressEscape();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    pressCtrlK();
    expect(screen.getByRole("dialog", { name: /command palette/i })).toBeInTheDocument();
  });

  it("restores focus to the invoking element when closed with Escape", () => {
    render(
      <div>
        <button type="button">Invoking control</button>
        <CommandPalette />
      </div>,
    );

    const invoker = screen.getByRole("button", { name: "Invoking control" });
    invoker.focus();
    expect(invoker).toHaveFocus();

    pressCmdK();
    expect(screen.getByRole("combobox")).toHaveFocus();

    pressEscape();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(invoker).toHaveFocus();
  });

  it("traps Tab and Shift+Tab focus within the dialog", () => {
    render(<CommandPalette defaultOpen />);

    const combobox = screen.getByRole("combobox");
    const closeBtn = screen.getByRole("button", { name: /close command palette/i });

    expect(combobox).toHaveFocus();

    // Shift+Tab from first element wraps to last focusable element (close button)
    fireEvent.keyDown(combobox, { key: "Tab", shiftKey: true });
    expect(closeBtn).toHaveFocus();

    // Tab from last element wraps back to first focusable element (combobox)
    fireEvent.keyDown(closeBtn, { key: "Tab" });
    expect(combobox).toHaveFocus();
  });

  it("supports arrow-key navigation and updates aria-activedescendant", () => {
    render(<CommandPalette defaultOpen />);

    const combobox = screen.getByRole("combobox");
    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(3);

    expect(combobox).toHaveAttribute("aria-activedescendant", options[0].id);
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    expect(combobox).toHaveAttribute("aria-activedescendant", options[1].id);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(options[0]).toHaveAttribute("aria-selected", "false");

    fireEvent.keyDown(combobox, { key: "ArrowUp" });
    expect(combobox).toHaveAttribute("aria-activedescendant", options[0].id);

    fireEvent.keyDown(combobox, { key: "End" });
    expect(combobox).toHaveAttribute(
      "aria-activedescendant",
      options[options.length - 1].id,
    );

    fireEvent.keyDown(combobox, { key: "Home" });
    expect(combobox).toHaveAttribute("aria-activedescendant", options[0].id);
  });

  it("activates a navigation target on Enter and closes the palette", () => {
    render(<CommandPalette defaultOpen />);

    const combobox = screen.getByRole("combobox");
    // Item 0 is Dashboard, Item 1 is Trades
    fireEvent.keyDown(combobox, { key: "ArrowDown" });
    fireEvent.keyDown(combobox, { key: "Enter" });

    expect(mockPush).toHaveBeenCalledWith("/trades");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("filters commands as the user types and activates the matched route", async () => {
    const user = userEvent.setup();
    render(<CommandPalette defaultOpen />);

    const combobox = screen.getByRole("combobox");
    await user.type(combobox, "admin audit");

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent(/admin audit/i);

    fireEvent.keyDown(combobox, { key: "Enter" });
    expect(mockPush).toHaveBeenCalledWith("/admin/audit");
  });

  it("exposes primary routes including trades, streams, vault, and admin audit", () => {
    render(<CommandPalette defaultOpen />);

    expect(screen.getByRole("option", { name: /^Trades$/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /^Payment Streams$/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /^Vault$/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /^Admin Audit$/i })).toBeInTheDocument();
  });

  it("triggers theme toggle, locale switch, and wallet connect actions", async () => {
    const user = userEvent.setup();
    render(<CommandPalette defaultOpen />);

    // Theme toggle
    await user.type(screen.getByRole("combobox"), "toggle theme");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(mockSetTheme).toHaveBeenCalledWith("light");

    // Locale switch
    pressCmdK();
    await user.type(screen.getByRole("combobox"), "switch locale");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(mockSetLocale).toHaveBeenCalledWith("pcm");

    // Wallet connect
    pressCmdK();
    await user.type(screen.getByRole("combobox"), "connect wallet");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(mockConnectWallet).toHaveBeenCalledTimes(1);
  });

  it("reuses GlobalSearch query logic to surface live search results", async () => {
    jest.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    render(<CommandPalette defaultOpen />);
    await user.type(screen.getByRole("combobox"), "maize");

    act(() => {
      jest.advanceTimersByTime(300);
    });

    await waitFor(() => {
      expect(mockSearch).toHaveBeenCalledWith("test-token", "maize");
    });

    await waitFor(() => {
      expect(screen.getByText("Maize Escrow #42")).toBeInTheDocument();
    });

    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(mockPush).toHaveBeenCalledWith("/trades/trade-42");

    jest.useRealTimers();
  });
});
