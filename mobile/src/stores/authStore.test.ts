import * as SecureStore from 'expo-secure-store';

import { readTokenWithMigration, useAuthStore } from './authStore';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const get = SecureStore.getItemAsync as jest.Mock;
const set = SecureStore.setItemAsync as jest.Mock;
const del = SecureStore.deleteItemAsync as jest.Mock;

describe('readTokenWithMigration', () => {
  beforeEach(() => jest.clearAllMocks());

  it('migrates the legacy key to the new key', async () => {
    get.mockImplementation(async (k: string) =>
      k === 'amana_token' ? 'tok' : null,
    );
    await expect(readTokenWithMigration()).resolves.toBe('tok');
    expect(set).toHaveBeenCalledWith('innov8_token', 'tok');
    expect(del).toHaveBeenCalledWith('amana_token');
  });

  it('uses the new key without touching the legacy one', async () => {
    get.mockResolvedValue('new');
    await expect(readTokenWithMigration()).resolves.toBe('new');
    expect(set).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  it('returns null when neither key exists', async () => {
    get.mockResolvedValue(null);
    await expect(readTokenWithMigration()).resolves.toBeNull();
  });
});

describe('session expiry and restore (issue #341)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    del.mockResolvedValue(undefined);
    set.mockResolvedValue(undefined);
    useAuthStore.setState({ token: 'tok', walletAddress: 'GADDR', disconnectReason: null });
  });

  afterEach(() => jest.restoreAllMocks());

  it('deletes everything stored for the session and records why it ended', async () => {
    await useAuthStore.getState().expireSession('expired');
    for (const key of ['innov8_token', 'amana_token', 'amana_refresh_token', 'innov8_wallet_address']) {
      expect(del).toHaveBeenCalledWith(key);
    }
    expect(useAuthStore.getState()).toMatchObject({
      token: null,
      walletAddress: null,
      disconnectReason: 'expired',
    });
  });

  it('still signs out when the device cannot delete a stored value', async () => {
    del.mockRejectedValue(new Error('keychain locked'));
    await expect(useAuthStore.getState().expireSession('expired')).resolves.toBeUndefined();
    expect(useAuthStore.getState().token).toBeNull();
  });

  it('restores the wallet address with the token after a relaunch', async () => {
    useAuthStore.setState({ token: null, walletAddress: null });
    get.mockImplementation(async (key: string) =>
      ({ innov8_token: 'tok', innov8_wallet_address: 'GADDR' })[key] ?? null,
    );
    await useAuthStore.getState().getToken();
    expect(useAuthStore.getState()).toMatchObject({ token: 'tok', walletAddress: 'GADDR' });
  });
});
