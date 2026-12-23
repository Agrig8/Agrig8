import React from "react";
import { render, screen, waitFor, within, act } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";
import {
  ReputationHistoryChart,
  summarizeReputationHistory,
  sortReputationHistory,
} from "@/components/organisms/ReputationHistoryChart";
import {
  ReputationPercentileBadges,
  formatPercentileOrdinal,
  getEarnedReputationPercentileBands,
  getReputationPercentileBand,
} from "@/components/organisms/ReputationPercentileBadges";
import {
  reputationCohortFixture,
  reputationHistoryEmptyFixture,
  reputationHistoryFixture,
  reputationProfileFixture,
} from "@/lib/storyFixtures";
import type {
  ReputationCohort,
  ReputationHistoryPoint,
  ReputationResponse,
} from "@/lib/api/types";
import {
  normalizeReputationCohort,
  normalizeReputationHistory,
} from "@/lib/api/reputation";

expect.extend(toHaveNoViolations);

// ── Page integration mocks ───────────────────────────────────────────────────

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock("@/hooks/useAuth", () => ({
  useAuth: jest.fn(),
}));

jest.mock("@/lib/api", () => ({
  api: {
    reputation: {
      getMyReputation: jest.fn(),
      getMyReputationHistory: jest.fn(),
    },
  },
  ApiError: class ApiError extends Error {
    status: number;
    data: unknown;
    constructor(status: number, message: string, data?: unknown) {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.data = data;
    }
  },
}));

jest.mock("@/components/ui/RepScoreRing", () => ({
  RepScoreRing: () => <div data-testid="rep-score-ring" />,
}));

jest.mock("@/components/ui/Skeleton", () => ({
  Skeleton: ({ className }: { className?: string }) => (
    <div data-testid="skeleton" className={className} />
  ),
}));

jest.mock("@/components/ui/Button", () => ({
  Button: ({
    children,
    onClick,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) => (
    <button onClick={onClick} {...rest}>
      {children}
    </button>
  ),
}));

import ReputationPage from "../page";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api";

const mockedUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;
const mockedGetMyReputation = api.reputation
  .getMyReputation as jest.MockedFunction<typeof api.reputation.getMyReputation>;
const mockedGetMyReputationHistory = api.reputation
  .getMyReputationHistory as jest.MockedFunction<
  typeof api.reputation.getMyReputationHistory
>;

const authenticatedAuth = {
  token: "test-token",
  isAuthenticated: true,
  isLoading: false,
  address: "GABCDEFGHIJKLMNOPXYZ",
  isWalletConnected: true,
  isWalletDetected: true,
  shortAddress: "GABCDE...MNOPXYZ",
  error: null,
  connectWallet: jest.fn(),
  authenticate: jest.fn(),
  logout: jest.fn(),
  refreshAuth: jest.fn(),
};

// ── Chart tests ──────────────────────────────────────────────────────────────

describe("ReputationHistoryChart", () => {
  it("renders the score series from fixtures", () => {
    render(<ReputationHistoryChart points={reputationHistoryFixture} />);

    expect(screen.getByTestId("reputation-history-chart")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: /reputation score history chart/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId("reputation-history-point")).toHaveLength(
      reputationHistoryFixture.length,
    );
    expect(screen.getByTestId("reputation-history-line")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /reputation score history/i }),
    ).toBeInTheDocument();
  });

  it("renders an empty-history state when there are no points", () => {
    render(<ReputationHistoryChart points={reputationHistoryEmptyFixture} />);

    const empty = screen.getByTestId("reputation-history-empty");
    expect(empty).toBeInTheDocument();
    expect(empty).toHaveAttribute("role", "status");
    expect(
      screen.getByLabelText("No reputation score history yet"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("reputation-history-svg")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("reputation-history-table"),
    ).not.toBeInTheDocument();
  });

  it("provides an accessible data-table fallback with the same series values", () => {
    render(<ReputationHistoryChart points={reputationHistoryFixture} />);

    const table = screen.getByTestId("reputation-history-table");
    const rows = within(table).getAllByRole("row");

    expect(rows).toHaveLength(reputationHistoryFixture.length + 1);
    const bodyRows = rows.slice(1);
    const expected = sortReputationHistory(reputationHistoryFixture);

    bodyRows.forEach((row, index) => {
      const cells = within(row).getAllByRole("cell");
      expect(cells[0].querySelector("time")).toHaveAttribute(
        "dateTime",
        expected[index].recordedAt,
      );
      expect(cells[1]).toHaveTextContent(String(expected[index].score));
    });
  });

  it("sorts an unordered series oldest-first in both chart and table", () => {
    const unordered: ReputationHistoryPoint[] = [
      reputationHistoryFixture[2],
      reputationHistoryFixture[0],
      reputationHistoryFixture[4],
    ];
    render(<ReputationHistoryChart points={unordered} />);

    const table = screen.getByTestId("reputation-history-table");
    const bodyRows = within(table).getAllByRole("row").slice(1);
    expect(bodyRows.map((row) => within(row).getAllByRole("cell")[1].textContent)).toEqual([
      "62",
      "75",
      "84",
    ]);
  });

  it("renders a single snapshot without inventing a trend line", () => {
    const single: ReputationHistoryPoint[] = [
      { score: 73, recordedAt: "2026-05-01T12:00:00.000Z" },
    ];
    render(<ReputationHistoryChart points={single} />);

    expect(screen.getAllByTestId("reputation-history-point")).toHaveLength(1);
    expect(
      screen.queryByTestId("reputation-history-line"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("1 snapshot")).toBeInTheDocument();
  });

  it("summarizes trends for assistive technology", () => {
    expect(summarizeReputationHistory([])).toMatch(/no reputation score history/i);
    expect(
      summarizeReputationHistory([
        { score: 60, recordedAt: "2026-01-01T00:00:00.000Z" },
      ]),
    ).toMatch(/60/);
    expect(summarizeReputationHistory(reputationHistoryFixture)).toMatch(
      /up 22 points across 5 recorded snapshots/i,
    );
  });

  it("has no axe violations", async () => {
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

// ── Percentile badge tests ───────────────────────────────────────────────────

describe("ReputationPercentileBadges", () => {
  describe("band boundaries", () => {
    it.each([
      [100, "Top 10%"],
      [90, "Top 10%"],
      [89.99, "Top 25%"],
      [75, "Top 25%"],
      [74.99, "Top 50%"],
      [50, "Top 50%"],
      [49.99, null],
      [0, null],
    ] as [number, string | null][])(
      "maps percentile %p to band %p",
      (percentile, expectedLabel) => {
        expect(getReputationPercentileBand(percentile)?.label ?? null).toBe(
          expectedLabel,
        );
      },
    );

    it("returns all earned bands in descending order", () => {
      expect(
        getEarnedReputationPercentileBands(90).map((band) => band.label),
      ).toEqual(["Top 10%", "Top 25%", "Top 50%"]);
      expect(
        getEarnedReputationPercentileBands(89.99).map((band) => band.label),
      ).toEqual(["Top 25%", "Top 50%"]);
      expect(
        getEarnedReputationPercentileBands(49.99).map((band) => band.label),
      ).toEqual([]);
    });

    it("rejects non-finite and out-of-range percentiles", () => {
      expect(getReputationPercentileBand(Number.NaN)).toBeNull();
      expect(getReputationPercentileBand(-1)).toBeNull();
      expect(getReputationPercentileBand(101)).toBeNull();
    });
  });

  describe("ordinal formatting", () => {
    it.each([
      [0, "0th percentile"],
      [1, "1st percentile"],
      [2, "2nd percentile"],
      [3, "3rd percentile"],
      [11, "11th percentile"],
      [12, "12th percentile"],
      [13, "13th percentile"],
      [21, "21st percentile"],
      [82, "82nd percentile"],
      [90, "90th percentile"],
      [100, "100th percentile"],
    ])("formats %p as %p", (value, expected) => {
      expect(formatPercentileOrdinal(value)).toBe(expected);
    });
  });

  describe("rendering", () => {
    it("renders API-provided percentile and band from cohort fixtures", () => {
      render(<ReputationPercentileBadges cohort={reputationCohortFixture} />);

      expect(
        screen.getByTestId("reputation-percentile-badges"),
      ).toBeInTheDocument();
      expect(screen.getByTestId("percentile-band-badge")).toHaveTextContent(
        "Top 25%",
      );
      expect(screen.getByTestId("percentile-value-badge")).toHaveTextContent(
        "82nd percentile",
      );
      expect(screen.getByText(/1,240 traders/i)).toBeInTheDocument();
      expect(screen.getByText(/cohort average trust score: 68/i)).toBeInTheDocument();
    });

    it.each([
      [90, "Top 10%", "90th percentile"],
      [89.99, "Top 25%", "89th percentile"],
      [75, "Top 25%", "75th percentile"],
      [74.99, "Top 50%", "74th percentile"],
      [49.99, null, "49th percentile"],
      [100, "Top 10%", "100th percentile"],
      [0, null, "0th percentile"],
    ] as [number, string | null, string][])(
      "renders boundary percentile %p correctly",
      (percentile, bandLabel, valueLabel) => {
        const cohort: ReputationCohort = { percentile };
        render(<ReputationPercentileBadges cohort={cohort} />);

        if (bandLabel === null) {
          expect(
            screen.queryByTestId("percentile-band-badge"),
          ).not.toBeInTheDocument();
        } else {
          expect(screen.getByTestId("percentile-band-badge")).toHaveTextContent(
            bandLabel,
          );
        }
        expect(screen.getByTestId("percentile-value-badge")).toHaveTextContent(
          valueLabel,
        );
      },
    );

    it("renders nothing when the API did not provide cohort percentile data", () => {
      const { container } = render(<ReputationPercentileBadges cohort={null} />);
      expect(container).toBeEmptyDOMElement();
    });

    it.each([Number.NaN, -1, 101])(
      "renders nothing for an invalid percentile (%p)",
      (percentile) => {
        const { container } = render(
          <ReputationPercentileBadges cohort={{ percentile }} />,
        );
        expect(container).toBeEmptyDOMElement();
      },
    );

    it("has no axe violations", async () => {
      const { container } = render(
        <ReputationPercentileBadges cohort={reputationCohortFixture} />,
      );
      expect(await axe(container)).toHaveNoViolations();
    });
  });
});

// ── Reputation page integration ──────────────────────────────────────────────

describe("ReputationPage history and cohort integration", () => {
  const profileWithHistory: ReputationResponse = {
    ...reputationProfileFixture,
    scoreHistory: [],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockedUseAuth.mockReturnValue(
      authenticatedAuth as ReturnType<typeof useAuth>,
    );
    mockedGetMyReputation.mockResolvedValue(profileWithHistory);
    mockedGetMyReputationHistory.mockResolvedValue(reputationHistoryFixture);
  });

  it("renders the history chart and percentile badges from API data", async () => {
    await act(async () => {
      render(<ReputationPage />);
    });

    await waitFor(() => {
      expect(screen.getByTestId("reputation-history-chart")).toBeInTheDocument();
    });

    expect(screen.getAllByTestId("reputation-history-point")).toHaveLength(
      reputationHistoryFixture.length,
    );

    const table = screen.getByTestId("reputation-history-table");
    const bodyRows = within(table).getAllByRole("row").slice(1);
    expect(
      bodyRows.map((row) => within(row).getAllByRole("cell")[1].textContent),
    ).toEqual(reputationHistoryFixture.map((point) => String(point.score)));

    expect(
      screen.getByTestId("reputation-percentile-badges"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("percentile-band-badge")).toHaveTextContent(
      "Top 25%",
    );
  });

  it("renders embedded score history when the history endpoint returns empty", async () => {
    mockedGetMyReputation.mockResolvedValue(reputationProfileFixture);
    mockedGetMyReputationHistory.mockResolvedValue([]);

    await act(async () => {
      render(<ReputationPage />);
    });

    await waitFor(() => {
      expect(screen.getByTestId("reputation-history-chart")).toBeInTheDocument();
    });

    expect(screen.getAllByTestId("reputation-history-point")).toHaveLength(
      reputationHistoryFixture.length,
    );
  });

  it("shows the chart empty state when the API has no score history", async () => {
    mockedGetMyReputation.mockResolvedValue({
      ...profileWithHistory,
      scoreHistory: [],
      cohort: undefined,
    });
    mockedGetMyReputationHistory.mockResolvedValue([]);

    await act(async () => {
      render(<ReputationPage />);
    });

    await waitFor(() => {
      expect(
        screen.getByTestId("reputation-history-empty"),
      ).toBeInTheDocument();
    });
  });
});

// ── Reputation API normalization ─────────────────────────────────────────────

describe("reputation API normalization", () => {
  it("normalizes the paginated snapshot endpoint shape", () => {
    expect(
      normalizeReputationHistory({
        data: [
          {
            id: 2,
            trustScore: 84,
            totalTrades: 5,
            successRate: 80,
            createdAt: "2026-04-14T10:00:00.000Z",
          },
          {
            id: 1,
            trustScore: 62,
            totalTrades: 2,
            successRate: 50,
            createdAt: "2026-01-12T09:00:00.000Z",
          },
        ],
        nextCursor: null,
      }),
    ).toEqual([
      { score: 84, recordedAt: "2026-04-14T10:00:00.000Z" },
      { score: 62, recordedAt: "2026-01-12T09:00:00.000Z" },
    ]);
  });

  it.each([
    reputationHistoryFixture,
    { history: reputationHistoryFixture },
    { scoreHistory: reputationHistoryFixture },
  ])("normalizes supported history payload shapes", (payload) => {
    expect(normalizeReputationHistory(payload)).toEqual(reputationHistoryFixture);
  });

  it("drops malformed history entries", () => {
    expect(
      normalizeReputationHistory([
        { score: 70, recordedAt: "2026-01-01T00:00:00.000Z" },
        { score: Number.NaN, recordedAt: "2026-01-02T00:00:00.000Z" },
        { score: 80 },
        "invalid",
      ]),
    ).toEqual([{ score: 70, recordedAt: "2026-01-01T00:00:00.000Z" }]);
  });

  it("normalizes API-provided cohort percentile data without computing it locally", () => {
    expect(normalizeReputationCohort(reputationCohortFixture)).toEqual(
      reputationCohortFixture,
    );
    expect(normalizeReputationCohort({ cohortPercentile: 91, size: 40 })).toEqual({
      percentile: 91,
      cohortSize: 40,
      averageScore: undefined,
    });
    expect(normalizeReputationCohort({ trustScore: 95 })).toBeNull();
  });
});
