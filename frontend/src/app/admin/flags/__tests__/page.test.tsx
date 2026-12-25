import { render, screen, waitFor } from "@testing-library/react";
import AdminFlagsPage from "../page";
import { useAuth } from "@/hooks/useAuth";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { useFlags } from "@/components/FeatureFlagsProvider";
import {
  FLAG_NAMES,
  type FeatureFlags,
  type FlagSources,
} from "@/lib/featureFlags";

const mockReplace = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace }),
  usePathname: () => "/admin/flags",
}));

jest.mock("@/hooks/useAuth");
jest.mock("@/hooks/useIsAdmin");
jest.mock("@/components/FeatureFlagsProvider");

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;
const mockUseIsAdmin = useIsAdmin as jest.MockedFunction<typeof useIsAdmin>;
const mockUseFlags = useFlags as jest.MockedFunction<typeof useFlags>;

// Typed fixture list derived from the registered catalog.
const fixtureFlagValues = Object.fromEntries(
  FLAG_NAMES.map((name, index) => [name, index % 2 === 0]),
) as FeatureFlags;
const fixtureSources = Object.fromEntries(
  FLAG_NAMES.map((name, index) => [name, index % 3 === 0 ? "env" : "remote"]),
) as FlagSources;
const fixtureFlags: ReturnType<typeof useFlags> = {
  ...fixtureFlagValues,
  isLoading: false,
  sources: fixtureSources,
  isFeatureEnabled: jest.fn(),
  isFeatureEnabledForUser: jest.fn(),
  refresh: jest.fn(),
};

describe("AdminFlagsPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseFlags.mockReturnValue(fixtureFlags);
  });

  it("redirects non-admins to /access-denied and renders no catalog", async () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
    } as ReturnType<typeof useAuth>);
    mockUseIsAdmin.mockReturnValue(false);

    render(<AdminFlagsPage />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/access-denied");
    });
    expect(screen.queryByTestId("flag-catalog-table")).not.toBeInTheDocument();
  });

  it("redirects unauthenticated callers to /access-denied", async () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    } as ReturnType<typeof useAuth>);
    mockUseIsAdmin.mockReturnValue(false);

    render(<AdminFlagsPage />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/access-denied");
    });
  });

  it("renders the full flag catalog for admins with state, description, audience, and source", () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
    } as ReturnType<typeof useAuth>);
    mockUseIsAdmin.mockReturnValue(true);

    render(<AdminFlagsPage />);

    expect(screen.getByTestId("flag-catalog-table")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(FLAG_NAMES.length + 1);
    expect(mockReplace).not.toHaveBeenCalled();

    for (const name of FLAG_NAMES) {
      expect(screen.getByTestId(`flag-row-${name}`)).toBeInTheDocument();
    }

    expect(screen.getByText("Admin UI pages (streams, batch actions, feature toggles).")).toBeInTheDocument();
    expect(screen.getByText("Admin UI pages (streams, batch actions, feature toggles).").closest("tr")).toHaveTextContent(
      "adminUI",
    );
    expect(screen.getAllByText("Remote").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Env override").length).toBeGreaterThan(0);
  });
});
