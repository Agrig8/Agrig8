import React from "react";
import { render } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";
import AdminFlagsPage from "@/app/admin/flags/page";
import { useAuth } from "@/hooks/useAuth";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { useFlags } from "@/components/FeatureFlagsProvider";
import { FLAG_NAMES, getFeatureFlags, getFlagSources } from "@/lib/featureFlags";

expect.extend(toHaveNoViolations);

jest.mock("next/navigation", () => ({
  useRouter: () => ({ replace: jest.fn() }),
  usePathname: () => "/admin/flags",
}));

jest.mock("@/hooks/useAuth");
jest.mock("@/hooks/useIsAdmin");
jest.mock("@/components/FeatureFlagsProvider");

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;
const mockUseIsAdmin = useIsAdmin as jest.MockedFunction<typeof useIsAdmin>;
const mockUseFlags = useFlags as jest.MockedFunction<typeof useFlags>;

describe("Accessibility audit — admin flags catalog", () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
    } as ReturnType<typeof useAuth>);
    mockUseIsAdmin.mockReturnValue(true);
    mockUseFlags.mockReturnValue({
      ...getFeatureFlags(),
      isLoading: false,
      sources: getFlagSources(),
      isFeatureEnabled: (flag) => getFeatureFlags()[flag],
      isFeatureEnabledForUser: (flag) => getFeatureFlags()[flag],
      refresh: jest.fn(),
    });
  });

  it("renders the catalog as an accessible data table", async () => {
    const { container, getByRole } = render(
      <main>
        <AdminFlagsPage />
      </main>,
    );

    expect(getByRole("table")).toBeInTheDocument();
    expect(
      container.querySelectorAll("tbody tr"),
    ).toHaveLength(FLAG_NAMES.length);

    expect(await axe(container)).toHaveNoViolations();
  });
});
