import { renderHook, act, waitFor } from '@testing-library/react-native';
import { useWalletReconnect } from './useWalletReconnect';
import { useAuthStore } from '../stores/authStore';
import { authApi } from '../api/auth';

jest.mock('../api/auth', () => ({
  authApi: {
    generateChallenge: jest.fn(),
    verifyChallenge: jest.fn(),
  },
}));

jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: jest.fn(() => jest.fn()),
}));

const mockExpireSession = jest.fn().mockResolvedValue(undefined);

jest.mock('../stores/authStore', () => {
  const store: { token: string | null; walletAddress: string | null } = {
    token: 'tok',
    walletAddress: 'GADDR',
  };
  return {
    useAuthStore: jest.fn(() => ({
      ...store,
      setToken: jest.fn(async (t: string) => { store.token = t; }),
      clearAuth: jest.fn(async () => { store.token = null; }),
      expireSession: mockExpireSession,
    })),
  };
});

const mockedAuthApi = authApi as jest.Mocked<typeof authApi>;

describe('useWalletReconnect (issue #63)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reports connected when token is present', () => {
    const { result } = renderHook(() => useWalletReconnect());
    expect(result.current.status).toBe('connected');
  });

  it('calls generateChallenge and verifyChallenge on reconnect', async () => {
    mockedAuthApi.generateChallenge.mockResolvedValue({ challenge: 'ch' } as never);
    mockedAuthApi.verifyChallenge.mockResolvedValue({ token: 'new-tok' } as never);

    const { result } = renderHook(() => useWalletReconnect());
    await act(async () => { await result.current.reconnect(); });

    await waitFor(() => {
      expect(result.current.status).toBe('connected');
    });
    expect(mockedAuthApi.generateChallenge).toHaveBeenCalledWith('GADDR');
    expect(mockedAuthApi.verifyChallenge).toHaveBeenCalledWith('GADDR', 'ch');
  });

  it('sets error status when reconnect API call fails', async () => {
    mockedAuthApi.generateChallenge.mockRejectedValue(new Error('timeout'));

    const { result } = renderHook(() => useWalletReconnect());
    await act(async () => { await result.current.reconnect(); });

    await waitFor(() => {
      expect(result.current.status).toBe('error');
    });
  });

  it.each([
    ['an API error', { status: 401 }],
    ['a raw HTTP error', { response: { status: 401 } }],
  ])('treats a 401 as an expired session (%s)', async (_label, error) => {
    mockedAuthApi.generateChallenge.mockRejectedValue(error);

    const { result } = renderHook(() => useWalletReconnect());
    await act(async () => { await result.current.reconnect(); });

    expect(mockExpireSession).toHaveBeenCalledWith('expired');
    expect(result.current.status).toBe('expired');
  });

  it('keeps the session when a reconnect fails for another reason', async () => {
    mockedAuthApi.generateChallenge.mockRejectedValue({ status: 500 });

    const { result } = renderHook(() => useWalletReconnect());
    await act(async () => { await result.current.reconnect(); });

    expect(mockExpireSession).not.toHaveBeenCalled();
    expect(result.current.status).toBe('error');
  });

  it('is connected again once the stored session loads after a relaunch', () => {
    const session = {
      token: null as string | null,
      walletAddress: 'GADDR',
      setToken: jest.fn(),
      clearAuth: jest.fn(),
      expireSession: mockExpireSession,
    };
    const defaultStore = (useAuthStore as unknown as jest.Mock).getMockImplementation();
    (useAuthStore as unknown as jest.Mock).mockImplementation(() => session);

    const { result, rerender } = renderHook(() => useWalletReconnect());
    session.token = 'stored-tok';
    rerender({});

    expect(result.current.status).toBe('connected');
    (useAuthStore as unknown as jest.Mock).mockImplementation(defaultStore);
  });

  it('clears auth and sets disconnected when no walletAddress', async () => {
    (useAuthStore as jest.Mock).mockReturnValueOnce({
      token: null,
      walletAddress: null,
      setToken: jest.fn(),
      clearAuth: jest.fn(),
    });

    const { result } = renderHook(() => useWalletReconnect());
    await act(async () => { await result.current.reconnect(); });

    await waitFor(() => {
      expect(result.current.status).toBe('disconnected');
    });
  });
});
