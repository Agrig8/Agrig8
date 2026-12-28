import { act, fireEvent, render, screen } from "@testing-library/react";
import RegisterSW from "../RegisterSW";
import {
  activateWaitingWorker,
  isServiceWorkerSupported,
  registerServiceWorker,
  type RegisterServiceWorkerOptions,
} from "@/lib/register-sw";

jest.mock("@/lib/register-sw", () => ({
  registerServiceWorker: jest.fn(),
  activateWaitingWorker: jest.fn(),
  isServiceWorkerSupported: jest.fn(),
}));

const mockRegister = registerServiceWorker as jest.Mock;
const mockActivate = activateWaitingWorker as jest.Mock;
const mockSupported = isServiceWorkerSupported as jest.Mock;

const reload = jest.fn();
let controllerListeners: Array<() => void> = [];
let cleanupMock: jest.Mock;
let capturedOptions: RegisterServiceWorkerOptions | undefined;

function fakeWorker(): ServiceWorker {
  return { postMessage: jest.fn() } as unknown as ServiceWorker;
}

describe("RegisterSW", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    controllerListeners = [];
    cleanupMock = jest.fn();
    capturedOptions = undefined;

    mockSupported.mockReturnValue(true);
    mockActivate.mockReturnValue(true);

    const container = {
      addEventListener: jest.fn((type: string, listener: () => void) => {
        if (type === "controllerchange") controllerListeners.push(listener);
      }),
      removeEventListener: jest.fn(),
    };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: container,
    });

    mockRegister.mockImplementation((options: RegisterServiceWorkerOptions) => {
      capturedOptions = options;
      return cleanupMock;
    });
  });

  afterEach(() => {
    delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
  });

  it("registers the service worker successfully and cleans up on unmount", () => {
    const { unmount } = render(<RegisterSW reloadPage={reload} />);

    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("sw-update-prompt")).not.toBeInTheDocument();

    unmount();
    expect(cleanupMock).toHaveBeenCalledTimes(1);
  });

  it("handles registration failure without rendering a prompt", () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    mockRegister.mockImplementation(() => {
      throw new Error("registration failed");
    });

    expect(() => render(<RegisterSW reloadPage={reload} />)).not.toThrow();
    expect(screen.queryByTestId("sw-update-prompt")).not.toBeInTheDocument();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("renders an update prompt when a waiting worker is available", () => {
    render(<RegisterSW reloadPage={reload} />);

    act(() => {
      capturedOptions?.onUpdateAvailable?.(fakeWorker());
    });

    expect(screen.getByTestId("sw-update-prompt")).toBeInTheDocument();
    expect(screen.getByText(/update available/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /reload to update/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /later/i })).toBeInTheDocument();
  });

  it("activates the waiting worker and reloads on controllerchange", () => {
    const worker = fakeWorker();
    render(<RegisterSW reloadPage={reload} />);

    act(() => {
      capturedOptions?.onUpdateAvailable?.(worker);
    });

    fireEvent.click(screen.getByRole("button", { name: /reload to update/i }));

    expect(mockActivate).toHaveBeenCalledWith(worker);
    expect(reload).not.toHaveBeenCalled();

    act(() => {
      controllerListeners.forEach((listener) => listener());
    });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads directly when no waiting worker can be activated", () => {
    mockActivate.mockReturnValue(false);
    render(<RegisterSW reloadPage={reload} />);

    act(() => {
      capturedOptions?.onUpdateAvailable?.(fakeWorker());
    });

    fireEvent.click(screen.getByRole("button", { name: /reload to update/i }));

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("dismisses the update prompt when Later is clicked", () => {
    const worker = fakeWorker();
    render(<RegisterSW reloadPage={reload} />);

    act(() => {
      capturedOptions?.onUpdateAvailable?.(worker);
    });

    fireEvent.click(screen.getByRole("button", { name: /later/i }));

    expect(screen.queryByTestId("sw-update-prompt")).not.toBeInTheDocument();
    expect(mockActivate).not.toHaveBeenCalled();

    act(() => {
      controllerListeners.forEach((listener) => listener());
    });
    expect(reload).not.toHaveBeenCalled();
  });
});
