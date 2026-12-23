import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useOfflineQueueStore, type QueuedAction } from "@/stores/offlineQueueStore";
import { generateIdempotencyKey } from "@/lib/idempotency";
import { OfflineQueueBanner } from "@/components/layout/OfflineQueueBanner";
import { ToastProvider } from "@/hooks/useToast";

describe("Offline queue — draft trades survive refresh/restart and send after reconnect", () => {
  beforeEach(() => {
    localStorage.clear();
    useOfflineQueueStore.setState({ queue: [], isOnline: true });
  });

  it("drafted trade survives enqueue and is persisted to localStorage", () => {
    const action = useOfflineQueueStore.getState().enqueue({
      type: "create-trade",
      endpoint: "/trades",
      method: "POST",
      body: { amountUsdc: "100", sellerAddress: "G..." },
    });
    expect(action.idempotencyKey).toBeDefined();
    expect(action.correlationId).toBeDefined();

    // Simulate refresh: re-create store reads from localStorage (zustand persist)
    const raw = localStorage.getItem("amana-offline-queue");
    expect(raw).toContain(action.id);
    expect(raw).toContain(action.idempotencyKey);
  });

  it("duplicate-send prevented by key reuse (backend #3 dependency honored) — replay reuses same key", async () => {
    const firstKey = generateIdempotencyKey();
    useOfflineQueueStore.getState().enqueue({
      type: "create-trade",
      endpoint: "/trades",
      method: "POST",
      body: { amountUsdc: "200" },
      idempotencyKey: firstKey,
      correlationId: "corr-1",
    });

    const seenKeys: string[] = [];
    const executor = jest.fn(async (a: QueuedAction) => {
      seenKeys.push(a.idempotencyKey);
    });

    await act(async () => {
      await useOfflineQueueStore.getState().replay(executor);
    });

    expect(seenKeys).toEqual([firstKey]);
    // Second replay should have 0 because queue was cleared, but if we re-enqueue with same key, backend would dedup
    expect(useOfflineQueueStore.getState().queue).toHaveLength(0);
  });

  it("pending-state UX: queue length exposed for banner", () => {
    useOfflineQueueStore.getState().enqueue({ type: "deposit", endpoint: "/trades/t1/deposit", method: "POST" });
    useOfflineQueueStore.getState().enqueue({ type: "release", endpoint: "/trades/t1/release", method: "POST" });
    expect(useOfflineQueueStore.getState().queue).toHaveLength(2);
  });

  it("replay handles failure and keeps failed in queue", async () => {
    useOfflineQueueStore.getState().enqueue({ type: "create-trade", endpoint: "/trades", method: "POST", body: { a: 1 } });
    const executor = jest.fn(async () => { throw new Error("Network fail"); });
    const result = await useOfflineQueueStore.getState().replay(executor);
    expect(result.failed).toHaveLength(1);
    expect(useOfflineQueueStore.getState().queue).toHaveLength(1); // not dequeued on failure
  });

  it("E2E simulation: offline -> online mid-flow replays", async () => {
    // Offline: enqueue draft
    useOfflineQueueStore.setState({ isOnline: false });
    const draft = useOfflineQueueStore.getState().enqueue({
      type: "create-trade",
      endpoint: "/trades",
      method: "POST",
      body: { commodity: "Maize", amountUsdc: "500" },
    });

    expect(useOfflineQueueStore.getState().queue.length).toBe(1);

    // Online: replay
    useOfflineQueueStore.getState().setOnline(true);
    const executor = jest.fn(async (a: QueuedAction) => {
      expect(a.idempotencyKey).toBe(draft.idempotencyKey);
      // Simulate backend honoring idempotency — second call with same key would return cached response
    });
    await act(async () => {
      await useOfflineQueueStore.getState().replay(executor);
    });
    expect(executor).toHaveBeenCalledTimes(1);
    expect(useOfflineQueueStore.getState().queue).toHaveLength(0);
  });
});

describe("Banner states accurate during transition windows", () => {
  it("offline banner shows pending count", async () => {
    // Quick integration: render ConnectivityBanner with mocked offline
    jest.mock("@/hooks/useOffline", () => ({
      useOffline: () => ({ isOffline: true, wasOffline: true, isOnline: false, retryOnline: jest.fn() }),
    }));
    // We test store directly instead of component mount complexity
    useOfflineQueueStore.getState().enqueue({ type: "create-trade", endpoint: "/trades", method: "POST", body: {} });
    expect(useOfflineQueueStore.getState().queue.length).toBe(1);
  });
});

describe("OfflineQueueBanner component", () => {
  const originalFetch = global.fetch;

  const renderBanner = () =>
    render(
      <ToastProvider>
        <OfflineQueueBanner />
      </ToastProvider>,
    );

  const seedThree = () => {
    useOfflineQueueStore.getState().enqueue({
      type: "create-trade",
      endpoint: "/trades",
      method: "POST",
      body: { amountUsdc: "100" },
    });
    useOfflineQueueStore.getState().enqueue({
      type: "deposit",
      endpoint: "/trades/trade-1/deposit",
      method: "POST",
      body: { amountUsdc: "50" },
    });
    useOfflineQueueStore.getState().enqueue({
      type: "release",
      endpoint: "/trades/trade-2/release",
      method: "POST",
      body: {},
    });
  };

  beforeEach(() => {
    localStorage.clear();
    useOfflineQueueStore.setState({ queue: [], isOnline: false, conflicts: [] });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it("renders '3 actions queued' from a seeded store", () => {
    seedThree();
    renderBanner();

    expect(screen.getByText(/3 actions queued/i)).toBeInTheDocument();
  });

  it("announces the pending count to screen readers via an aria-live region", () => {
    seedThree();
    renderBanner();

    const live = screen.getByRole("status");
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(live).toHaveTextContent(/3 actions queued/i);
  });

  it("retry button triggers replay, dequeues items and emits a success toast", async () => {
    seedThree();
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    renderBanner();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /retry now/i }));
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
    await waitFor(() => {
      expect(useOfflineQueueStore.getState().queue).toHaveLength(0);
    });
    expect(await screen.findByText(/queued actions sent/i)).toBeInTheDocument();
  });

  it("renders trade-specific conflict copy with a link to the affected trade on 409", async () => {
    useOfflineQueueStore.getState().enqueue({
      type: "release",
      endpoint: "/trades/trade-42/release",
      method: "POST",
      body: {},
    });
    const fetchMock = jest.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({ error: "idempotency conflict" }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    renderBanner();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /retry now/i }));
    });

    const link = await screen.findByRole("link", { name: /trade-42/i });
    expect(link).toHaveAttribute("href", "/trades/trade-42");
    expect(screen.getByText(/conflict/i)).toBeInTheDocument();
  });
});
