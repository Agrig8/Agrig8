import { waitFor } from "@testing-library/react";
import {
  activateWaitingWorker,
  registerServiceWorker,
  type RegisterServiceWorkerOptions,
} from "../register-sw";

type Listener = (event: Event) => void;

function createEventTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    listeners,
    addEventListener: jest.fn((type: string, listener: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    }),
    removeEventListener: jest.fn((type: string, listener: Listener) => {
      listeners.get(type)?.delete(listener);
    }),
    dispatch(type: string) {
      listeners.get(type)?.forEach((listener) => listener(new Event(type)));
    },
  };
}

function createWorker() {
  const target = createEventTarget();
  const worker = {
    state: "installing",
    postMessage: jest.fn(),
    addEventListener: target.addEventListener,
    removeEventListener: target.removeEventListener,
  } as unknown as ServiceWorker;

  return {
    worker,
    target,
    setState(state: ServiceWorkerState) {
      (worker as unknown as { state: ServiceWorkerState }).state = state;
      target.dispatch("statechange");
    },
  };
}

function createRegistration() {
  const target = createEventTarget();
  const registration = {
    waiting: null as ServiceWorker | null,
    installing: null as ServiceWorker | null,
    addEventListener: target.addEventListener,
    removeEventListener: target.removeEventListener,
  } as unknown as ServiceWorkerRegistration;
  return { registration, target };
}

interface ServiceWorkerContainerMock {
  controller: ServiceWorker | null;
  register: jest.Mock;
  addEventListener: jest.Mock;
  removeEventListener: jest.Mock;
}

function installServiceWorkerMock() {
  const target = createEventTarget();
  const container: ServiceWorkerContainerMock = {
    controller: null,
    register: jest.fn(),
    addEventListener: target.addEventListener,
    removeEventListener: target.removeEventListener,
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: container,
  });
  return container;
}

function setReadyState(state: DocumentReadyState) {
  Object.defineProperty(document, "readyState", {
    configurable: true,
    value: state,
  });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("register-sw", () => {
  afterEach(() => {
    delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
    setReadyState("complete");
    jest.restoreAllMocks();
  });

  it("is a no-op when service workers are unsupported", () => {
    const options: RegisterServiceWorkerOptions = {
      onRegistered: jest.fn(),
      onUpdateAvailable: jest.fn(),
      onError: jest.fn(),
    };

    expect(() => {
      const cleanup = registerServiceWorker(options);
      cleanup();
    }).not.toThrow();
    expect(options.onRegistered).not.toHaveBeenCalled();
    expect(options.onError).not.toHaveBeenCalled();
  });

  it("registers /sw.js on window load and reports success", async () => {
    const container = installServiceWorkerMock();
    setReadyState("loading");
    const { registration } = createRegistration();
    container.register.mockResolvedValue(registration);
    const onRegistered = jest.fn();

    const cleanup = registerServiceWorker({ onRegistered });
    expect(container.register).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("load"));
    await waitFor(() => expect(onRegistered).toHaveBeenCalledWith(registration));
    expect(container.register).toHaveBeenCalledWith("/sw.js");
    cleanup();
  });

  it("registers immediately when the document is already complete", async () => {
    const container = installServiceWorkerMock();
    setReadyState("complete");
    const { registration } = createRegistration();
    container.register.mockResolvedValue(registration);

    registerServiceWorker();
    await waitFor(() =>
      expect(container.register).toHaveBeenCalledWith("/sw.js"),
    );
  });

  it("reports registration failure through onError without throwing", async () => {
    const container = installServiceWorkerMock();
    setReadyState("complete");
    const error = new Error("registration failed");
    container.register.mockRejectedValue(error);
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    const onError = jest.fn();

    registerServiceWorker({ onError });
    await waitFor(() => expect(onError).toHaveBeenCalledWith(error));
    expect(warnSpy).toHaveBeenCalled();
  });

  it("notifies when a waiting worker exists on registration", async () => {
    const container = installServiceWorkerMock();
    setReadyState("complete");
    const { worker } = createWorker();
    const { registration } = createRegistration();
    registration.waiting = worker;
    container.controller = {} as ServiceWorker;
    container.register.mockResolvedValue(registration);
    const onUpdateAvailable = jest.fn();
    const onOfflineReady = jest.fn();

    registerServiceWorker({ onUpdateAvailable, onOfflineReady });
    await waitFor(() => expect(onUpdateAvailable).toHaveBeenCalledWith(worker));
    expect(onOfflineReady).not.toHaveBeenCalled();
  });

  it("notifies when an update worker reaches installed while controlled", async () => {
    const container = installServiceWorkerMock();
    setReadyState("complete");
    container.controller = {} as ServiceWorker;
    const { registration, target } = createRegistration();
    container.register.mockResolvedValue(registration);
    const onUpdateAvailable = jest.fn();

    registerServiceWorker({ onUpdateAvailable });
    await waitFor(() => expect(container.register).toHaveBeenCalled());

    const next = createWorker();
    registration.installing = next.worker;
    target.dispatch("updatefound");
    next.setState("installed");

    expect(onUpdateAvailable).toHaveBeenCalledWith(next.worker);
  });

  it("reports offline ready on first install without an existing controller", async () => {
    const container = installServiceWorkerMock();
    setReadyState("complete");
    container.controller = null;
    const { registration } = createRegistration();
    const next = createWorker();
    registration.installing = next.worker;
    container.register.mockResolvedValue(registration);
    const onUpdateAvailable = jest.fn();
    const onOfflineReady = jest.fn();

    registerServiceWorker({ onUpdateAvailable, onOfflineReady });
    await waitFor(() => expect(container.register).toHaveBeenCalled());

    next.setState("installed");

    expect(onOfflineReady).toHaveBeenCalledTimes(1);
    expect(onUpdateAvailable).not.toHaveBeenCalled();
  });

  it("posts SKIP_WAITING to the waiting worker", () => {
    const { worker } = createWorker();

    expect(activateWaitingWorker(worker)).toBe(true);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(activateWaitingWorker(null)).toBe(false);
    expect(activateWaitingWorker(undefined)).toBe(false);
  });

  it("ignores late registration callbacks after cleanup", async () => {
    const container = installServiceWorkerMock();
    setReadyState("complete");
    const { registration } = createRegistration();
    let resolveRegistration: (value: ServiceWorkerRegistration) => void = () => {};
    container.register.mockReturnValue(
      new Promise<ServiceWorkerRegistration>((resolve) => {
        resolveRegistration = resolve;
      }),
    );
    const onRegistered = jest.fn();

    const cleanup = registerServiceWorker({ onRegistered });
    cleanup();
    resolveRegistration(registration);
    await flush();

    expect(onRegistered).not.toHaveBeenCalled();
  });
});
