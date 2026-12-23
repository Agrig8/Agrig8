import { renderHook } from "@testing-library/react";
import { useOffline } from "../useOffline";
import { useOfflineBanner } from "../useOfflineBanner";

jest.mock("../useOffline", () => ({
  useOffline: jest.fn(),
}));

const mockUseOffline = useOffline as jest.Mock;

describe("useOfflineBanner", () => {
  const retryOnline = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("reports online state without showing a banner", () => {
    mockUseOffline.mockReturnValue({
      isOffline: false,
      wasOffline: false,
      isOnline: true,
      retryOnline,
    });

    const { result } = renderHook(() => useOfflineBanner());

    expect(result.current.status).toBe("online");
    expect(result.current.showBanner).toBe(false);
    expect(result.current.message).toBeNull();
    expect(result.current.retryOnline).toBe(retryOnline);
  });

  it("reports offline state with offline banner copy", () => {
    mockUseOffline.mockReturnValue({
      isOffline: true,
      wasOffline: true,
      isOnline: false,
      retryOnline,
    });

    const { result } = renderHook(() => useOfflineBanner());

    expect(result.current.status).toBe("offline");
    expect(result.current.showBanner).toBe(true);
    expect(result.current.message).toMatch(/offline/i);
    expect(result.current.isOnline).toBe(false);
  });

  it("reports reconnecting while offline recovery is pending", () => {
    mockUseOffline.mockReturnValue({
      isOffline: false,
      wasOffline: true,
      isOnline: true,
      retryOnline,
    });

    const { result } = renderHook(() => useOfflineBanner());

    expect(result.current.status).toBe("reconnecting");
    expect(result.current.showBanner).toBe(true);
    expect(result.current.message).toMatch(/restored/i);
  });
});
