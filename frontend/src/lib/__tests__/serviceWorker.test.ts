import * as fs from "fs";
import * as path from "path";
import * as vm from "vm";

type Listener = (event: unknown) => void;

interface FakeHeaders {
  get(name: string): string | null;
  entries(): Array<[string, string]>;
  [key: string]: unknown;
}

class FakeResponse {
  ok: boolean;
  status: number;
  body: string;
  headers: FakeHeaders;

  constructor(body: string, init: { status?: number; headers?: Record<string, string> } = {}) {
    this.body = body;
    this.status = init.status ?? 200;
    this.ok = this.status >= 200 && this.status < 300;
    const headerEntries = Object.entries(init.headers ?? {});
    const lower = new Map(headerEntries.map(([key, value]) => [key.toLowerCase(), value]));
    this.headers = Object.assign(Object.create(null), {
      get: (name: string) => lower.get(name.toLowerCase()) ?? null,
      entries: () => headerEntries,
    }) as FakeHeaders;
  }

  clone() {
    return new FakeResponse(this.body, {
      status: this.status,
      headers: Object.fromEntries(this.headers.entries()),
    });
  }

  async text() {
    return this.body;
  }
}

function cacheKey(input: unknown): string {
  if (typeof input === "string") return input;
  if (input && typeof input === "object" && "url" in input) {
    const value = (input as { url: string }).url;
    const url = new URL(value);
    return `${url.pathname}${url.search}`;
  }
  return String(input);
}

function createServiceWorkerHarness(offlineHtml: string) {
  const publicDir = path.join(process.cwd(), "public");
  const swSource = fs.readFileSync(path.join(publicDir, "sw.js"), "utf8");
  const staticAssets: Record<string, string> = {
    "/": "<html><body>home</body></html>",
    "/manifest.json": "{}",
    "/offline.html": offlineHtml,
  };

  const stores = new Map<string, Map<string, FakeResponse>>();
  const cacheApi = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return {
        async addAll(requests: string[]) {
          requests.forEach((request) => {
            store.set(request, new FakeResponse(staticAssets[request] ?? "asset"));
          });
        },
        async put(input: unknown, response: FakeResponse) {
          store.set(cacheKey(input), response);
        },
      };
    },
    async keys() {
      return Array.from(stores.keys());
    },
    async delete(name: string) {
      return stores.delete(name);
    },
    async match(input: unknown) {
      const key = cacheKey(input);
      for (const store of stores.values()) {
        const hit = store.get(key);
        if (hit) return hit;
      }
      return undefined;
    },
  };

  const listeners: Record<string, Listener[]> = {};
  const self = {
    addEventListener(type: string, listener: Listener) {
      (listeners[type] ??= []).push(listener);
    },
    skipWaiting: jest.fn(),
    clients: { claim: jest.fn() },
  };
  const fetchMock = jest.fn();
  const context = vm.createContext({
    self,
    caches: cacheApi,
    fetch: fetchMock,
    Response: FakeResponse,
    URL,
    console,
  });

  vm.runInContext(swSource, context);

  return { listeners, self, fetchMock, stores };
}

async function dispatchLifecycle(
  listeners: Record<string, Listener[]>,
  type: string,
) {
  let pending: Promise<unknown> | undefined;
  for (const listener of listeners[type] ?? []) {
    listener({
      waitUntil: (promise: Promise<unknown>) => {
        pending = promise;
      },
    });
  }
  await pending;
}

async function dispatchFetch(
  listeners: Record<string, Listener[]>,
  request: { method: string; mode: string; url: string },
) {
  let responsePromise: Promise<FakeResponse> | undefined;
  for (const listener of listeners.fetch ?? []) {
    listener({
      request,
      respondWith: (promise: Promise<FakeResponse>) => {
        responsePromise = promise;
      },
    });
  }
  if (!responsePromise) throw new Error("fetch handler did not respond");
  return responsePromise;
}

describe("PWA service worker assets", () => {
  const publicDir = path.join(process.cwd(), "public");
  const offlineHtml = fs.readFileSync(path.join(publicDir, "offline.html"), "utf8");

  it("ships a standalone accessible offline fallback page", () => {
    expect(offlineHtml).toContain('<html lang="en">');
    expect(offlineHtml).toContain("You're offline");
    expect(offlineHtml).toContain("Try again");
    expect(offlineHtml).toContain("window.location.reload()");
  });

  it("precaches offline.html and waits for SKIP_WAITING before activating updates", async () => {
    const { listeners, self } = createServiceWorkerHarness(offlineHtml);

    await dispatchLifecycle(listeners, "install");
    expect(self.skipWaiting).not.toHaveBeenCalled();

    listeners.message?.[0]?.({ data: { type: "PING" } });
    expect(self.skipWaiting).not.toHaveBeenCalled();

    listeners.message?.[0]?.({ data: { type: "SKIP_WAITING" } });
    expect(self.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it("serves offline.html for navigation requests when the network fails", async () => {
    const { listeners, fetchMock } = createServiceWorkerHarness(offlineHtml);
    await dispatchLifecycle(listeners, "install");
    fetchMock.mockRejectedValue(new Error("offline"));

    const response = await dispatchFetch(listeners, {
      method: "GET",
      mode: "navigate",
      url: "https://app.example/trades/create",
    });

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toContain("You're offline");
  });

  it("caches and returns successful navigation responses when online", async () => {
    const { listeners, fetchMock, stores } = createServiceWorkerHarness(offlineHtml);
    await dispatchLifecycle(listeners, "install");
    fetchMock.mockResolvedValue(new FakeResponse("<html>trade create</html>"));

    const response = await dispatchFetch(listeners, {
      method: "GET",
      mode: "navigate",
      url: "https://app.example/trades/create",
    });

    expect(await response.text()).toBe("<html>trade create</html>");
    const cached = Array.from(stores.values()).some((store) =>
      store.has("/trades/create"),
    );
    expect(cached).toBe(true);
  });
});
