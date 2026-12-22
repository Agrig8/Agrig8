/**
 * Full trade journey against a mocked API (issue #329):
 * create, fund, confirm delivery, release, and dispute.
 *
 * `server` stands in for the backend. Signing a transaction moves the trade to its
 * next status, as the settlement webhook would, and the page picks it up by refetching.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { signTransaction } from "@stellar/freighter-api";
import CreateTradePage from "@/app/trades/create/page";
import TradeDetailPage from "@/app/trades/[id]/page";
import {
  TradeStatusTimeline,
  deriveStagesFromTradeStatus,
} from "@/components/trade/TradeStatusTimeline";
import { useAuth } from "@/hooks/useAuth";
import { useOffline } from "@/hooks/useOffline";
import { ToastProvider } from "@/hooks/useToast";
import { useWallet } from "@/hooks/useWallet";
import { _clearAllForTests } from "@/lib/actionDedup";
import { api, ApiError } from "@/lib/api";
import type { TradeResponse } from "@/lib/api/types";
import { FIXTURE_BUYER, FIXTURE_SELLER } from "@/lib/storyFixtures";
import { useOfflineQueueStore, type QueuedAction } from "@/stores/offlineQueueStore";
import { useTradeStore } from "@/stores/tradeStore";

jest.mock("next/navigation", () => ({
  useParams: () => ({ id: "trade-journey-1" }),
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock("@stellar/freighter-api", () => ({ signTransaction: jest.fn() }));
jest.mock("@/hooks/useAuth");
jest.mock("@/hooks/useOffline");
jest.mock("@/hooks/useWallet");
jest.mock("@/lib/api/trades", () => ({
  tradesApi: {
    list: jest.fn(),
    get: jest.fn(),
    create: jest.fn(),
    deposit: jest.fn(),
    confirmDelivery: jest.fn(),
    releaseFunds: jest.fn(),
    initiateDispute: jest.fn(),
  },
}));
jest.mock("@/lib/api", () => ({
  api: { trades: jest.requireMock("@/lib/api/trades").tradesApi },
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
  apiConfig: {
    getStellarNetworkPassphrase: () => "Test SDF Network ; September 2015",
    getStellarRpcUrl: () => "https://rpc.test",
  },
}));

const TRADE_ID = "trade-journey-1";
const TOKEN = "jwt-token";
// The story fixtures use readable placeholders, which the form rejects as invalid keys.
const SELLER_KEY = "GDNM7WSJ7VIUVK2TSZ2OQES5XR2663TZEIBFXRDT56B5IRLHERVWSXMU";
const BUYER_KEY = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const BUYER = FIXTURE_BUYER.walletAddress;
const SELLER = FIXTURE_SELLER.walletAddress;
const MEDIATOR = "GDEMO_MEDIATOR_00000000000000000000000000000000000000000";

const trades = jest.mocked(api.trades);
const originalFetch = global.fetch;
let server: TradeResponse;

function makeTrade(status: string): TradeResponse {
  return {
    tradeId: TRADE_ID,
    buyerAddress: BUYER,
    sellerAddress: SELLER,
    amountCngn: "225000",
    buyerLossBps: 5000,
    sellerLossBps: 5000,
    status,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function signInAs(address: string) {
  jest.mocked(useAuth).mockReturnValue({
    address,
    token: TOKEN,
    isAuthenticated: true,
    isWalletConnected: true,
    connectWallet: jest.fn(),
    authenticate: jest.fn(),
  } as unknown as ReturnType<typeof useAuth>);
}

function setOffline(isOffline: boolean) {
  jest.mocked(useOffline).mockReturnValue({
    isOffline,
    isOnline: !isOffline,
    wasOffline: false,
    retryOnline: jest.fn(),
  });
}

/** The next signature succeeds and settles the trade into `status`. */
function signingMovesTradeTo(status: string) {
  jest.mocked(signTransaction).mockImplementationOnce(async () => {
    server = { ...server, status };
    return { signedTxXdr: "signed-xdr", signerAddress: BUYER } as Awaited<
      ReturnType<typeof signTransaction>
    >;
  });
}

function storedStatus() {
  return useTradeStore.getState().trades.find((t) => t.tradeId === TRADE_ID)?.status;
}

/** Update the store ahead of the server, the way a list view would. */
async function updateStore(status: string, serverFn: () => Promise<void> = async () => {}) {
  await act(async () => {
    const pending = useTradeStore.getState().updateTrade(TRADE_ID, { status }, serverFn);
    expect(storedStatus()).toBe(status);
    await pending;
  });
}

function expectTimelineAt(
  status: Parameters<typeof deriveStagesFromTradeStatus>[0],
  title: string,
) {
  const { container, unmount } = render(
    <TradeStatusTimeline stages={deriveStagesFromTradeStatus(status)} />,
  );
  expect(container.querySelector('[aria-current="step"]')).toHaveTextContent(title);
  unmount();
}

async function openTradeAs(address: string, status: string) {
  cleanup();
  signInAs(address);
  render(<TradeDetailPage />);
  expect(await screen.findByText(status)).toBeInTheDocument();
}

async function sign() {
  fireEvent.click(await screen.findByTestId("tx-summary-confirm"));
  expect(await screen.findByText(/signed successfully/i)).toBeInTheDocument();
}

function fillField(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function fillCreateForm() {
  render(
    <ToastProvider>
      <CreateTradePage />
    </ToastProvider>,
  );
  expect(screen.getByRole("button", { name: "Continue to Negotiation" })).toBeDisabled();
  fillField("Commodity", "Maize");
  fillField("Quantity", "500");
  fillField(/price per unit/i, "450");
  fillField("Seller Stellar Address", SELLER_KEY);
  fillField("Buyer Stellar Address", BUYER_KEY);
  fireEvent.click(screen.getByRole("button", { name: "Continue to Negotiation" }));
  fireEvent.click(await screen.findByRole("button", { name: /review trade/i }));
  await screen.findByRole("button", { name: "Lock funds and create trade" });
}

async function submitCreateForm() {
  fireEvent.click(screen.getByRole("button", { name: "Lock funds and create trade" }));
  fireEvent.click(await screen.findByRole("button", { name: /accept|agree|understand/i }));
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  _clearAllForTests();
  useTradeStore.setState({ trades: [], total: 0, error: null, pendingActions: {} });
  useOfflineQueueStore.setState({ queue: [], isOnline: true });
  server = makeTrade("PENDING");

  signInAs(BUYER);
  setOffline(false);
  jest.mocked(useWallet).mockReturnValue({
    balance: "1000000",
    asset: "cNGN",
    loading: false,
    error: null,
    refetch: jest.fn(),
  });
  trades.get.mockImplementation(async () => server);
  trades.create.mockResolvedValue({
    tradeId: TRADE_ID,
    unsignedXdr: "create-xdr",
  } as Awaited<ReturnType<typeof api.trades.create>>);
  trades.deposit.mockResolvedValue({
    unsignedXdr: "deposit-xdr",
  } as Awaited<ReturnType<typeof api.trades.deposit>>);
  trades.confirmDelivery.mockResolvedValue({ unsignedXdr: "confirm-xdr" });
  trades.releaseFunds.mockResolvedValue({ unsignedXdr: "release-xdr" });
  trades.initiateDispute.mockResolvedValue({ unsignedXdr: "dispute-xdr" });
  global.fetch = jest.fn().mockResolvedValue({
    json: async () => ({ result: { hash: "tx-hash" } }),
  }) as unknown as typeof fetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe("Trade journey", () => {
  it("goes from creation to release, recovering from a failed deposit", async () => {
    // Create
    await fillCreateForm();
    signingMovesTradeTo("PENDING");
    await submitCreateForm();
    expect(await screen.findByText("Trade Created")).toBeInTheDocument();
    expect(screen.getByText(TRADE_ID)).toBeInTheDocument();
    expect(trades.create).toHaveBeenCalledWith(
      TOKEN,
      expect.objectContaining({ sellerAddress: SELLER_KEY, amountUsdc: "225000.0000000" }),
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
    act(() => useTradeStore.getState().addTrade(server));
    expect(storedStatus()).toBe("PENDING");
    expectTimelineAt("PENDING", "Trade Created");

    // Fund: the first attempt fails, and the store goes back to where it was
    await openTradeAs(BUYER, "PENDING");
    trades.deposit.mockRejectedValueOnce(new ApiError(503, "Service unavailable"));
    fireEvent.click(screen.getByTestId("action-deposit"));
    expect(await screen.findByText("Service unavailable")).toBeInTheDocument();
    await act(async () => {
      await expect(
        useTradeStore.getState().updateTrade(TRADE_ID, { status: "FUNDED" }, async () => {
          throw new ApiError(503, "Service unavailable");
        }),
      ).rejects.toThrow("Service unavailable");
    });
    expect(storedStatus()).toBe("PENDING");
    _clearAllForTests();

    // Fund: the retry works
    signingMovesTradeTo("FUNDED");
    fireEvent.click(screen.getByTestId("action-deposit"));
    await sign();
    expect(await screen.findByText("FUNDED")).toBeInTheDocument();
    expect(screen.queryByText("Service unavailable")).not.toBeInTheDocument();
    await updateStore("FUNDED");
    expectTimelineAt("IN TRANSIT", "Escrow Funded");

    // Confirm delivery, which makes the funds releasable
    signingMovesTradeTo("CONFIRMED");
    fireEvent.click(screen.getByTestId("action-confirm-delivery"));
    fireEvent.click(await screen.findByTestId("confirm-action-button"));
    await sign();
    expect(await screen.findByText("CONFIRMED")).toBeInTheDocument();
    await updateStore("CONFIRMED");

    // Release: the page offers this to the seller
    expect(screen.queryByTestId("action-release-funds")).not.toBeInTheDocument();
    await openTradeAs(SELLER, "CONFIRMED");
    signingMovesTradeTo("SETTLED");
    fireEvent.click(screen.getByTestId("action-release-funds"));
    fireEvent.click(await screen.findByTestId("confirm-action-button"));
    await sign();
    expect(await screen.findByText("SETTLED")).toBeInTheDocument();
    expect(screen.getByText(/no further actions are available/i)).toBeInTheDocument();
    await updateStore("SETTLED");
    expect(useTradeStore.getState().pendingActions).toEqual({});
    expectTimelineAt("SETTLED", "Settled");
  });

  it.each([
    ["deposit", BUYER, "PENDING", "action-deposit", false],
    ["confirmDelivery", BUYER, "FUNDED", "action-confirm-delivery", true],
    ["releaseFunds", SELLER, "CONFIRMED", "action-release-funds", true],
  ] as const)("shows an error and allows a retry when %s fails", async (call, who, status, button, asks) => {
    server = makeTrade(status);
    trades[call].mockRejectedValueOnce(new ApiError(500, "Server error"));
    await openTradeAs(who, status);

    const press = async () => {
      fireEvent.click(screen.getByTestId(button));
      if (asks) fireEvent.click(await screen.findByTestId("confirm-action-button"));
    };
    await press();
    expect(await screen.findByText("Server error")).toBeInTheDocument();
    expect(screen.getByTestId(button)).toBeEnabled();

    await press();
    expect(await screen.findByTestId("tx-summary-confirm")).toBeInTheDocument();
    expect(trades[call]).toHaveBeenCalledTimes(2);
  });

  it("lets the user try again when the wallet refuses to sign", async () => {
    jest.mocked(signTransaction).mockResolvedValueOnce({
      error: { message: "User declined" },
    } as unknown as Awaited<ReturnType<typeof signTransaction>>);
    await openTradeAs(BUYER, "PENDING");
    fireEvent.click(screen.getByTestId("action-deposit"));
    fireEvent.click(await screen.findByTestId("tx-summary-confirm"));

    expect(await screen.findByText("User declined")).toBeInTheDocument();
    expect(screen.getByText("PENDING")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("action-deposit")).toBeEnabled());
  });

  it("queues creation while offline and sends it once after reconnecting", async () => {
    setOffline(true);
    await fillCreateForm();
    await submitCreateForm();
    await waitFor(() => expect(useOfflineQueueStore.getState().queue).toHaveLength(1));
    expect(trades.create).not.toHaveBeenCalled();
    const [queued] = useOfflineQueueStore.getState().queue;

    const send = async (action: QueuedAction) => {
      await api.trades.create(
        TOKEN,
        action.body as Parameters<typeof api.trades.create>[1],
        { idempotencyKey: action.idempotencyKey },
      );
    };
    trades.create.mockRejectedValueOnce(new Error("Still offline"));
    await act(async () => {
      await useOfflineQueueStore.getState().replay(send);
    });
    expect(useOfflineQueueStore.getState().queue).toHaveLength(1);

    await act(async () => {
      await useOfflineQueueStore.getState().replay(send);
    });
    expect(useOfflineQueueStore.getState().queue).toHaveLength(0);
    for (const [, , options] of trades.create.mock.calls) {
      expect(options?.idempotencyKey).toBe(queued.idempotencyKey);
    }
  });

  it("takes a disputed trade away from both parties, and gives a mediator no controls", async () => {
    server = makeTrade("FUNDED");
    await openTradeAs(BUYER, "FUNDED");
    signingMovesTradeTo("DISPUTED");
    fireEvent.click(screen.getByTestId("action-dispute"));
    fireEvent.change(await screen.findByLabelText("Dispute reason"), {
      target: { value: "Goods arrived damaged" },
    });
    fireEvent.click(screen.getByTestId("confirm-action-button"));
    await sign();
    expect(trades.initiateDispute).toHaveBeenCalledWith(
      TOKEN,
      TRADE_ID,
      "Goods arrived damaged",
      "other",
    );

    for (const who of [BUYER, SELLER, MEDIATOR]) {
      await openTradeAs(who, "DISPUTED");
      expect(screen.queryByTestId(/^action-/)).not.toBeInTheDocument();
    }
    // Today the page treats a mediator like any other visitor.
    expect(screen.getByText(/you are not a party to this trade/i)).toBeInTheDocument();
  });

  it.todo("links a mediator to the Mediator Panel, once the page can recognise mediators");
  it.todo("links to the receipt after release (#313)");
});
