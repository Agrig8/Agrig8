/**
 * Tests for TradeDetailScreen (issue #251).
 * Covers each trade status rendering a distinct action set, and the
 * not-found / forbidden states.
 */

import { StyleSheet, TextInput, TouchableOpacity } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { useNetInfo } from '@react-native-community/netinfo';
import TradeDetailScreen from '../TradeDetailScreen';
import { useTradeStore } from '../../stores/tradeStore';
import { useAuthStore } from '../../stores/authStore';
import { tradeApi } from '../../api/trade';
import type { Trade } from '../../types/trade';
import { createTestNavigation, createTestRoute } from '../../test-utils/navigation';

const mockFontScale = { value: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 2, fontScale: mockFontScale.value }),
}));

// ─── Mocks ────────────────────────────────────────────────────────────────────

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

jest.mock('../../stores/tradeStore');
jest.mock('../../stores/authStore');
jest.mock('../../api/trade', () => ({
  tradeApi: {
    listNotes: jest.fn(),
    addNote: jest.fn(),
  },
}));
jest.mock('../../services/offline.service', () => ({
  offlineService: {
    setSecureItem: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('../../components/AdminErrorBanner', () => ({
  AdminErrorBanner: ({ view, onGoBack }: { view: { title: string }; onGoBack?: () => void }) => {
    const { Text, TouchableOpacity } = jest.requireActual('react-native') as typeof import('react-native');
    return (
      <>
        <Text>{view.title}</Text>
        {onGoBack && <TouchableOpacity onPress={onGoBack}><Text>Go back</Text></TouchableOpacity>}
      </>
    );
  },
}));

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockNavigation = createTestNavigation<'TradeDetail'>({
  navigate: mockNavigate,
  goBack: mockGoBack,
  dispatch: jest.fn(),
  setOptions: jest.fn(),
  addListener: jest.fn(() => jest.fn()),
  removeListener: jest.fn(),
  isFocused: jest.fn(() => true),
  canGoBack: jest.fn(() => true),
  reset: jest.fn(),
  getParent: jest.fn(),
  getState: jest.fn(),
  setParams: jest.fn(),
  replace: jest.fn(),
});

function makeRoute(tradeId: string) {
  return createTestRoute('TradeDetail', { tradeId });
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────

function makeTrade(overrides: Partial<Trade> = {}): Trade {
  return {
    id: 1,
    tradeId: 'trade-abc-001',
    buyerAddress: 'GBUYERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    sellerAddress: 'GSELLERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    amountUsdc: '1000',
    status: 'PENDING',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    ...overrides,
  };
}

const mockFetchTrade = jest.fn();
const mockConfirmDelivery = jest.fn();
const mockInitiateDispute = jest.fn();
const mockReleaseFunds = jest.fn();
const mockDeposit = jest.fn();
const mockClearErrorView = jest.fn();
const mockClearAuth = jest.fn();

function setupStore(trade: Trade | null, overrides: Partial<ReturnType<typeof useTradeStore>> = {}) {
  (useTradeStore as unknown as jest.Mock).mockReturnValue({
    currentTrade: trade,
    isLoading: false,
    errorView: null,
    lastActionErrorView: null,
    fetchTrade: mockFetchTrade.mockResolvedValue(undefined),
    confirmDelivery: mockConfirmDelivery.mockResolvedValue(undefined),
    initiateDispute: mockInitiateDispute.mockResolvedValue(undefined),
    releaseFunds: mockReleaseFunds.mockResolvedValue(undefined),
    deposit: mockDeposit.mockResolvedValue(undefined),
    clearErrorView: mockClearErrorView,
    ...overrides,
  });
  (useAuthStore as unknown as jest.Mock).mockReturnValue({
    clearAuth: mockClearAuth.mockResolvedValue(undefined),
  });
  (tradeApi.listNotes as jest.Mock).mockResolvedValue({ notes: [] });
}

// ─── Tests ────────────────────────────────────────────────────────────────────

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Loading state', () => {
  it('shows activity indicator while loading with no trade', () => {
    setupStore(null, { isLoading: true });
    const { UNSAFE_getByType } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    const { ActivityIndicator } = jest.requireActual('react-native') as typeof import('react-native');
    expect(UNSAFE_getByType(ActivityIndicator)).toBeTruthy();
  });
});

describe('Not-found / forbidden state', () => {
  it('renders not-found banner when trade is null and not loading', () => {
    setupStore(null, { isLoading: false });
    const { getByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('missing-id')} />,
    );
    expect(getByText('Trade not found')).toBeTruthy();
  });

  it('renders server-supplied error view when present', () => {
    setupStore(null, {
      isLoading: false,
      errorView: {
        title: 'Access denied',
        message: 'You do not have permission.',
        action: 'go_back',
        code: 'FORBIDDEN',
      },
    });
    const { getByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-forbidden')} />,
    );
    expect(getByText('Access denied')).toBeTruthy();
  });
});

describe('PENDING status', () => {
  it('shows Deposit Funds action and correct status badge', async () => {
    setupStore(makeTrade({ status: 'PENDING' }));
    const { getByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => {
      expect(getByText('Pending')).toBeTruthy();
      expect(getByText('💰 Deposit Funds')).toBeTruthy();
    });
  });

  it('does not show Confirm Delivery or Release Funds for PENDING', async () => {
    setupStore(makeTrade({ status: 'PENDING' }));
    const { queryByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => {
      expect(queryByText('✅ Confirm Delivery')).toBeNull();
      expect(queryByText('💸 Release Funds')).toBeNull();
    });
  });
});

describe('FUNDED status', () => {
  it('shows Confirm Delivery and Initiate Dispute actions', async () => {
    setupStore(makeTrade({ status: 'FUNDED' }));
    const { getByText, getAllByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => {
      expect(getAllByText('Funded').length).toBeGreaterThan(0);
      expect(getByText('✅ Confirm Delivery')).toBeTruthy();
      expect(getByText('⚠️ Initiate Dispute')).toBeTruthy();
    });
  });
});

describe('IN_TRANSIT status', () => {
  it('shows Confirm Delivery and Initiate Dispute actions', async () => {
    setupStore(makeTrade({ status: 'IN_TRANSIT' }));
    const { getByText, getAllByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => {
      expect(getAllByText('In Transit').length).toBeGreaterThan(0);
      expect(getByText('✅ Confirm Delivery')).toBeTruthy();
      expect(getByText('⚠️ Initiate Dispute')).toBeTruthy();
    });
  });
});

describe('DELIVERED status', () => {
  it('shows Release Funds and Initiate Dispute actions', async () => {
    setupStore(makeTrade({ status: 'DELIVERED' }));
    const { getByText, getAllByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => {
      expect(getAllByText('Delivered').length).toBeGreaterThan(0);
      expect(getByText('💸 Release Funds')).toBeTruthy();
      expect(getByText('⚠️ Initiate Dispute')).toBeTruthy();
    });
  });
});

describe('DISPUTED status', () => {
  it('shows Upload Evidence action', async () => {
    setupStore(makeTrade({ status: 'DISPUTED' }));
    const { getByText, getAllByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => {
      expect(getAllByText('Disputed').length).toBeGreaterThan(0);
      expect(getByText('📹 Upload Evidence')).toBeTruthy();
    });
  });

  it('navigates to EvidenceCapture on Upload Evidence press', async () => {
    setupStore(makeTrade({ status: 'DISPUTED' }));
    const { getByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => getByText('📹 Upload Evidence'));
    fireEvent.press(getByText('📹 Upload Evidence'));
    expect(mockNavigate).toHaveBeenCalledWith('EvidenceCapture', { tradeId: 'trade-abc-001' });
  });
});

describe('COMPLETED status', () => {
  it('shows no action buttons and fallback text', async () => {
    setupStore(makeTrade({ status: 'COMPLETED' }));
    const { getByText, getAllByText, queryByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => {
      expect(getAllByText('Completed').length).toBeGreaterThan(0);
      expect(getByText('No actions available for this trade status.')).toBeTruthy();
      expect(queryByText('💰 Deposit Funds')).toBeNull();
    });
  });
});

describe('REFUNDED status', () => {
  it('shows no action buttons and fallback text', async () => {
    setupStore(makeTrade({ status: 'REFUNDED' }));
    const { getByText, getAllByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => {
      expect(getAllByText('Refunded').length).toBeGreaterThan(0);
      expect(getByText('No actions available for this trade status.')).toBeTruthy();
    });
  });
});

describe('Trade deadline', () => {
  it('shows the remaining time and deadline in the local timezone', () => {
    const expiresAt = new Date(Date.now() + 90 * 60 * 1000).toISOString();
    setupStore(makeTrade({ status: 'IN_TRANSIT', expiresAt }));
    const { getByTestId, getByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    const localDeadline = new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(expiresAt));

    expect(getByTestId('trade-deadline')).toBeTruthy();
    expect(getByText('Trade deadline')).toBeTruthy();
    expect(getByText('1h 30m remaining')).toBeTruthy();
    expect(getByText(`Deadline: ${localDeadline}`)).toBeTruthy();
  });

  it('explains an elapsed deadline and omits countdowns after expiry', () => {
    setupStore(makeTrade({ status: 'DELIVERED', expiresAt: '2020-01-01T00:00:00.000Z' }));
    const { getByText, getAllByText, rerender, queryByTestId } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    expect(getByText('Trade deadline')).toBeTruthy();
    expect(getByText('Deadline passed')).toBeTruthy();

    setupStore(makeTrade({ status: 'EXPIRED', expiresAt: '2020-01-01T00:00:00.000Z' }));
    rerender(<TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />);
    expect(getAllByText('Expired').length).toBeGreaterThan(0);
    expect(queryByTestId('trade-deadline')).toBeNull();
  });
});

describe('Notes', () => {
  it('shows empty notes state initially', async () => {
    setupStore(makeTrade());
    const { getByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => {
      expect(getByText('No notes yet.')).toBeTruthy();
    });
  });

  it('renders loaded notes', async () => {
    setupStore(makeTrade());
    (tradeApi.listNotes as jest.Mock).mockResolvedValue({
      notes: [
        {
          id: 'note-1',
          tradeId: 'trade-abc-001',
          authorAddress: 'GBUYERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
          content: 'Shipment en route',
          createdAt: '2026-01-03T00:00:00.000Z',
        },
      ],
    });
    const { getByText } = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => {
      expect(getByText('Shipment en route')).toBeTruthy();
    });
  });
});

describe('Accessibility (issue #345)', () => {
  const online = { isConnected: true, isInternetReachable: true };
  const offline = { isConnected: false, isInternetReachable: false };
  const mockNetInfo = useNetInfo as jest.Mock;

  beforeEach(() => {
    mockFontScale.value = 1;
    mockNetInfo.mockReturnValue(online);
  });

  afterAll(() => mockNetInfo.mockReturnValue(online));

  async function renderStatus(status: Trade['status']) {
    setupStore(makeTrade({ status }));
    const screen = render(
      <TradeDetailScreen navigation={mockNavigation} route={makeRoute('trade-abc-001')} />,
    );
    await waitFor(() => expect(screen.getByText('No notes yet.')).toBeTruthy());
    return screen;
  }

  it.each(['PENDING', 'FUNDED', 'IN_TRANSIT', 'DELIVERED', 'DISPUTED', 'COMPLETED'] as const)(
    'labels every button and field when %s',
    async (status) => {
      const screen = await renderStatus(status);
      const controls = [
        ...screen.UNSAFE_getAllByType(TouchableOpacity),
        ...screen.UNSAFE_getAllByType(TextInput),
      ];
      for (const control of controls) {
        expect(control.props.accessibilityLabel?.trim()).toBeTruthy();
      }
    },
  );

  it('labels the dispute form', async () => {
    const screen = await renderStatus('DELIVERED');
    fireEvent.press(screen.getByLabelText('Initiate dispute'));
    for (const label of ['Dispute reason', 'Cancel dispute', 'Submit dispute']) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
  });

  it('puts the action buttons in the order they are read', async () => {
    const screen = await renderStatus('DELIVERED');
    const labels = screen
      .UNSAFE_getAllByType(TouchableOpacity)
      .map((control) => control.props.accessibilityLabel);
    expect(labels).toEqual([
      'Go back',
      'Share trade',
      'Save note',
      'Release funds',
      'Initiate dispute',
    ]);
  });

  it('marks Release Funds as disabled while offline', async () => {
    mockNetInfo.mockReturnValue(offline);
    const screen = await renderStatus('DELIVERED');
    expect(
      screen.getByTestId('release-funds-btn').props.accessibilityState.disabled,
    ).toBe(true);
    expect(screen.getByText(/You're offline/)).toBeTruthy();
  });

  it('enables Release Funds while online', async () => {
    const screen = await renderStatus('DELIVERED');
    expect(
      screen.getByTestId('release-funds-btn').props.accessibilityState.disabled,
    ).toBe(false);
  });

  it('gives action buttons room to grow at the largest text size', async () => {
    mockFontScale.value = 3.1;
    const screen = await renderStatus('DELIVERED');
    for (const id of ['release-funds-btn', 'initiate-dispute-btn', 'back-btn', 'share-btn']) {
      expectRoomToGrow(screen.getByTestId(id).props.style);
    }
  });
});

/** Styles that would cut text off when the OS text size is large. */
function expectRoomToGrow(style: StyleProp<ViewStyle>) {
  const flat = StyleSheet.flatten(style) ?? {};
  expect(flat.height).toBeUndefined();
  expect(flat.maxHeight).toBeUndefined();
  expect(Number(flat.minHeight)).toBeGreaterThanOrEqual(44);
}
