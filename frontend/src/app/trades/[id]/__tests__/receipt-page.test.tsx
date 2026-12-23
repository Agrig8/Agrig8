import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Mock the trade data source used by the receipt page.
const mockGetTrade = jest.fn();

jest.mock('@/lib/api/trades', () => ({
  getTrade: (...args: unknown[]) => mockGetTrade(...args),
}));

// Mock next/navigation so the page can be rendered outside the App Router.
const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

jest.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useParams: () => ({ id: 'trade-123' }),
}));

// Mock the timeline component to keep this test focused on the receipt page.
jest.mock('@/components/trade/TransactionTimeline', () => ({
  __esModule: true,
  default: ({ events }: { events: unknown[] }) => (
    <section aria-label="Transaction timeline">
      <h2>Transaction timeline</h2>
      <ul>
        {events.map((event, index) => (
          <li key={index}>{JSON.stringify(event)}</li>
        ))}
      </ul>
    </section>
  ),
}));

import ReceiptPage from '../receipt/page';

const completedTradeFixture = {
  id: 'trade-123',
  status: 'completed',
  createdAt: '2024-01-01T10:00:00.000Z',
  updatedAt: '2024-01-02T12:30:00.000Z',
  releasedAt: '2024-01-02T12:30:00.000Z',
  currency: 'USD',
  amount: 1500,
  fee: 15,
  buyer: { id: 'buyer-1', name: 'Ada Buyer', address: 'GBUYERADDRESS' },
  seller: { id: 'seller-1', name: 'Sam Seller', address: 'GSELLERADDRESS' },
  timeline: [
    { type: 'created', timestamp: '2024-01-01T10:00:00.000Z' },
    { type: 'funded', timestamp: '2024-01-01T11:00:00.000Z' },
    { type: 'released', timestamp: '2024-01-02T12:30:00.000Z' },
  ],
};

const pendingTradeFixture = {
  ...completedTradeFixture,
  id: 'trade-456',
  status: 'pending',
  releasedAt: null,
};

describe('ReceiptPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the receipt for a completed trade with headings, table semantics and controls', async () => {
    mockGetTrade.mockResolvedValue(completedTradeFixture);

    render(<ReceiptPage params={{ id: 'trade-123' }} />);

    // Wait for the async trade data to resolve.
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: /receipt/i,
    });
    expect(heading).toBeInTheDocument();

    // Heading order: h1 first, then h2 sections.
    const headings = screen.getAllByRole('heading');
    expect(headings[0].tagName).toBe('H1');
    const levels = headings.map((h) => Number(h.tagName.slice(1)));
    for (let i = 1; i < levels.length; i += 1) {
      expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1);
    }

    // Table semantics for parties/amounts.
    const table = screen.getByRole('table');
    expect(table).toBeInTheDocument();
    expect(within(table).getAllByRole('columnheader').length).toBeGreaterThan(0);
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(1);

    // Parties and amounts are rendered.
    expect(screen.getByText('Ada Buyer')).toBeInTheDocument();
    expect(screen.getByText('Sam Seller')).toBeInTheDocument();

    // Download and print controls.
    expect(
      screen.getByRole('button', { name: /download receipt/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /print/i })).toBeInTheDocument();
  });

  it('triggers window.print when the Print action is used', async () => {
    mockGetTrade.mockResolvedValue(completedTradeFixture);
    const printSpy = jest
      .spyOn(window, 'print')
      .mockImplementation(() => undefined);

    render(<ReceiptPage params={{ id: 'trade-123' }} />);

    const printButton = await screen.findByRole('button', { name: /print/i });
    await userEvent.click(printButton);

    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  it('returns the not-found path for a non-completed trade', async () => {
    mockGetTrade.mockResolvedValue(pendingTradeFixture);

    expect(() => render(<ReceiptPage params={{ id: 'trade-456' }} />)).toThrow(
      'NEXT_NOT_FOUND',
    );
    expect(mockNotFound).toHaveBeenCalled();
  });
});