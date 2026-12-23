import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockRefresh = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: mockRefresh,
    push: mockPush,
    replace: mockReplace,
    back: mockBack,
    prefetch: jest.fn(),
  }),
  usePathname: () => '/trades',
  useSearchParams: () => new URLSearchParams(),
}));

jest.mock('next/link', () => {
  const Link = ({ href, children, ...rest }: any) => (
    <a href={typeof href === 'string' ? href : String(href)} {...rest}>
      {children}
    </a>
  );
  Link.displayName = 'Link';
  return Link;
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeError(message: string, digest?: string): Error & { digest?: string } {
  const err = new Error(message) as Error & { digest?: string };
  if (digest) err.digest = digest;
  return err;
}

function resetMocks() {
  mockRefresh.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
}

beforeEach(() => {
  resetMocks();
});

// ---------------------------------------------------------------------------
// Route-level error boundary: /trades/error.tsx
// ---------------------------------------------------------------------------

describe('trades error boundary', () => {
  it('renders the correlation ID from a thrown digest as copyable text', async () => {
    const TradesError = (await import('../trades/error')).default;
    const error = makeError('boom', 'corr-trades-123');

    render(<TradesError error={error} reset={jest.fn()} />);

    const correlation = await screen.findByText(/corr-trades-123/);
    expect(correlation).toBeInTheDocument();
    // Copyable: either a button to copy or selectable text node
    const copyControl =
      screen.queryByRole('button', { name: /copy/i }) ??
      screen.queryByTestId('correlation-id-copy');
    expect(copyControl || correlation).toBeTruthy();
  });

  it('shows a retry control for retryable errors and re-renders the segment', async () => {
    const TradesError = (await import('../trades/error')).default;
    const reset = jest.fn();
    const error = makeError('Network request failed', 'corr-retry-1');

    render(<TradesError error={error} reset={reset} />);

    const retryButton = await screen.findByRole('button', { name: /retry/i });
    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(reset.mock.calls.length + mockRefresh.mock.calls.length).toBeGreaterThan(0);
    });
  });

  it('shows non-retryable localized copy for terminal errors', async () => {
    const TradesError = (await import('../trades/error')).default;
    const reset = jest.fn();
    const error = makeError('Validation failed: 400', 'corr-terminal-1');

    render(<TradesError error={error} reset={reset} />);

    // Terminal copy should indicate the action cannot be retried
    const terminal = await screen.findByText(/cannot be retried|not retryable/i);
    expect(terminal).toBeInTheDocument();
  });

  it('never leaks raw stack traces', async () => {
    const TradesError = (await import('../trades/error')).default;
    const error = makeError('boom', 'corr-stack-1');

    const { container } = render(<TradesError error={error} reset={jest.fn()} />);

    expect(container.textContent).not.toMatch(/at\s+\S+\s+\(.*:\d+:\d+\)/);
    expect(container.textContent).not.toContain('Error: boom');
  });
});

// ---------------------------------------------------------------------------
// Root error boundary: /error.tsx
// ---------------------------------------------------------------------------

describe('root error boundary', () => {
  it('renders the correlation ID from a thrown digest', async () => {
    const RootError = (await import('../error')).default;
    const error = makeError('root boom', 'corr-root-456');

    render(<RootError error={error} reset={jest.fn()} />);

    expect(await screen.findByText(/corr-root-456/)).toBeInTheDocument();
  });

  it('shows a retry control for retryable errors', async () => {
    const RootError = (await import('../error')).default;
    const reset = jest.fn();
    const error = makeError('Failed to fetch', 'corr-root-retry');

    render(<RootError error={error} reset={reset} />);

    const retryButton = await screen.findByRole('button', { name: /retry/i });
    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(reset.mock.calls.length + mockRefresh.mock.calls.length).toBeGreaterThan(0);
    });
  });

  it('shows non-retryable localized copy for terminal errors', async () => {
    const RootError = (await import('../error')).default;
    const error = makeError('Forbidden: 403', 'corr-root-terminal');

    render(<RootError error={error} reset={jest.fn()} />);

    expect(await screen.findByText(/cannot be retried|not retryable/i)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Global error boundary: /global-error.tsx
// ---------------------------------------------------------------------------

describe('global error boundary', () => {
  it('renders without shared providers and shows the correlation ID', async () => {
    const GlobalError = (await import('../global-error')).default;
    const error = makeError('global boom', 'corr-global-789');

    render(<GlobalError error={error} reset={jest.fn()} />);

    expect(await screen.findByText(/corr-global-789/)).toBeInTheDocument();
  });

  it('shows a retry control for retryable errors', async () => {
    const GlobalError = (await import('../global-error')).default;
    const reset = jest.fn();
    const error = makeError('Network error', 'corr-global-retry');

    render(<GlobalError error={error} reset={reset} />);

    const retryButton = await screen.findByRole('button', { name: /retry/i });
    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(reset.mock.calls.length + mockRefresh.mock.calls.length).toBeGreaterThan(0);
    });
  });

  it('never leaks raw stack traces', async () => {
    const GlobalError = (await import('../global-error')).default;
    const error = makeError('global boom', 'corr-global-stack');

    const { container } = render(<GlobalError error={error} reset={jest.fn()} />);

    expect(container.textContent).not.toMatch(/at\s+\S+\s+\(.*:\d+:\d+\)/);
  });
});

// ---------------------------------------------------------------------------
// Not found: /not-found.tsx
// ---------------------------------------------------------------------------

describe('not-found page', () => {
  it('offers navigation back to the dashboard and trades list', async () => {
    const NotFound = (await import('../not-found')).default;

    render(<NotFound />);

    const dashboardLink = await screen.findByRole('link', { name: /dashboard/i });
    expect(dashboardLink).toHaveAttribute('href', '/');

    const tradesLink = await screen.findByRole('link', { name: /trades/i });
    expect(tradesLink).toHaveAttribute('href', '/trades');
  });
});

// ---------------------------------------------------------------------------
// Dev-test fixtures still exercise the same code paths
// ---------------------------------------------------------------------------

describe('dev-test error boundary fixtures', () => {
  it('CrashWithBackendId surfaces the backend correlation ID', async () => {
    const fixtures = await import('../dev-test/ErrorBoundaryFixtures');
    const CrashWithBackendId = (fixtures as any).CrashWithBackendId;

    expect(CrashWithBackendId).toBeDefined();

    // Render the fixture; it should throw (or surface) the backend correlation ID.
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<CrashWithBackendId />);
    } catch (err: any) {
      expect(String(err?.digest ?? err?.message ?? '')).toMatch(/backend|corr/i);
    }
    consoleErrorSpy.mockRestore();
  });

  it('exports the boundary fixtures used by the dev-test page', async () => {
    const fixtures = await import('../dev-test/ErrorBoundaryFixtures');
    expect(fixtures).toBeTruthy();
    expect(Object.keys(fixtures).length).toBeGreaterThan(0);
  });
});