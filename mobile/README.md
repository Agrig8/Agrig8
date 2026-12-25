# 🌾 Amana Mobile

This folder contains the official React Native mobile client for **Amana**, a decentralized escrow protocol designed to secure agricultural trade across different regions.

Amana eliminates the "Trust Gap" between buyers and sellers using Soroban Smart Contracts on the Stellar network, ensuring fair trade even when parties are hundreds of miles apart.

## About Amana

**Amana** provides a programmable safety net for regional commodity trading:

- **Smart Escrow**: Secure funds holding using cNGN/stablecoins on the Stellar network
- **Dynamic Loss Sharing**: Negotiable risk-sharing ratios (e.g., 50/50, 70/30) for handling transit accidents
- **Proof-of-Delivery (PoD)**: Mandatory video-based verification involving buyer and driver
- **Automated Settlement**: Flat 1% platform fee deducted upon successful trade completion
- **Volatility Protection**: Stellar Path Payments allow users to pay in local currency (NGN) while locking value in cNGN

## Mobile Features

- Wallet-based authentication via Stellar Freighter
- Secure token storage on device
- Offline-aware state management
- Mediator dispute resolution

## Offline handling

Admin operations (stream clawback, lock, terminate) are guarded against
accidental submission when the mobile device is offline.

- **Detection** — built on `@react-native-community/netinfo`. The custom
  hook at `src/hooks/useNetworkStatus.ts` exposes a simple
  `{ isOffline: boolean }` derived from `isInternetReachable` and
  `isConnected`, so the admin screen reacts the moment connectivity is
  lost or restored.
- **Admin UX** — `src/screens/AdminStreamsOverviewScreen.tsx` renders an
  `OfflineBanner` (see `src/components/OfflineBanner.tsx`) at the top of
  the list and disables the **Clawback**, **Lock**, and **Terminate**
  buttons. Disabled buttons carry `accessibilityState={{ disabled: true }}`
  for screen-reader users and drop taps natively, so no submission is
  attempted while offline.
- **Why a hook wrapper** — the hook hides the full `useNetInfo` state,
  which keeps unit tests trivial: mock
  `src/hooks/useNetworkStatus.ts` with one function returning the
  desired `isOffline` value.
- **Caching** — for read-only screens the existing `offlineService`
  (`src/services/offline.service.ts`) already serves cached trades
  from SQLite while offline. Write paths (such as admin actions) are
  intentionally *not* queued and must wait until the device is back
  online.

### Tests

```bash
cd mobile
pnpm test
```

`AdminStreamsOverviewScreen.test.tsx` includes offline scenarios that
assert the banner is shown and that admin submit buttons are disabled
when `useNetworkStatus()` reports `isOffline: true`.

## Tech Stack

- **Framework**: React Native with Expo
- **Language**: TypeScript
- **Navigation**: React Navigation (stack-based)
- **State Management**: Zustand for lightweight store management
- **Wallet**: Stellar Freighter integration
- **Notifications**: Expo Push Notifications / Firebase Cloud Messaging
- **Secure Storage**: Expo Secure Store for token persistence
- **Code Quality**: ESLint, Prettier, TypeScript strict mode

## Getting Started

### Prerequisites

- Node.js 20+ / npm or yarn
- Expo CLI: `npm install -g expo-cli`
- iOS Simulator (on macOS) or Android Emulator

### Install dependencies

```bash
cd mobile
npm install
```

### Environment

Copy the example env file:

```bash
cp .env.example .env.local
```

See the [Environment variables](#environment-variables) section below for the full variable reference.

Configure for your environment:

- `EXPO_PUBLIC_API_URL` – backend API endpoint (default: http://localhost:4000)
- `EXPO_PUBLIC_API_VERSION_PREFIX` – API version prefix (default: `/api/v1`). Leave as-is
  to use the versioned backend lane; set empty to fall back to legacy aliases (deprecated).
  Admin and health endpoints are never versioned.
- `EXPO_PUBLIC_STELLAR_NETWORK` – testnet or public network
- `EXPO_PUBLIC_PUSH_PROVIDER` – expo or firebase

### Run in development

```bash
npm start
```

Then select:

- `i` for iOS Simulator
- `a` for Android Emulator
- `w` for web (requires `expo-web`)

### Build for production

```bash
npm run build
```

### Type check

```bash
npm run type-check
```

### Lint

```bash
npm run lint
```

## Project structure

- `src/api/` – API client and service methods, plus admin error mapping ([docs/admin-errors.md](docs/admin-errors.md))
- `src/components/` – Shared UI components (e.g. `AdminErrorBanner`)
- `src/stores/` – Zustand state management
- `src/screens/` – Screen components
- `src/App.tsx` – Root app component
- `app.config.ts` – Expo configuration

## Admin error handling

Backend admin endpoints can return rich error payloads. The mobile app wraps
every Axios error in a typed `AdminApiError`, maps the backend `code` to a
user-friendly view (title / action), and renders it through a single
`AdminErrorBanner` component. 403s and network failures are handled with
the same component (sign-out / retry respectively). All four mobile admin
screens (`AdminStreamsOverview`, `AdminTradesBatch`, `AdminContract`,
`AdminFeatures`) use the same error pattern.

See [`docs/admin-errors.md`](docs/admin-errors.md) for the full code → action
table, the per-screen error-slot model, and how to add a new error code.

## High-value trade re-authentication (#269)

Confirming delivery or releasing funds on a trade **above a threshold** requires
a fresh biometric check (Face ID / fingerprint), falling back to the device
passcode, via `expo-local-authentication`. Trades at or below the threshold are
unaffected. If the check fails, is cancelled, or the device has no passcode or
biometrics, the action is blocked.

The threshold comes from the existing feature-flag mechanism:

| Flag | `enabled` | `value` |
|------|-----------|---------|
| `high_value_trade_reauth` | turns the check on/off (supports `rolloutPercentage`) | threshold in USDC |

Set it from the admin API, e.g. `PATCH /api/admin/features/high_value_trade_reauth`
with `{ "enabled": true, "value": 5000 }`. The app reads it from
`GET /features/high_value_trade_reauth`. If the flag cannot be loaded (offline,
API error) the check stays on with a default threshold of 1,000 USDC, so it is
never silently skipped. Logic: `src/services/highValueReauth.ts`.

## Tablet and large-screen layout (#270)

Breakpoints live in `src/constants/theme.ts` (`BREAKPOINTS`, `LAYOUT`) and are
read through `useResponsiveLayout()`:

- **≥ 768dp:** the trade list and trade detail render side by side (list pane
  38% of the width, clamped to 320–440dp). Tapping a trade updates the detail
  pane instead of pushing a new screen.
- **Tablet widths:** single-column screens (create trade, wallet connect,
  evidence capture, about, home, vault, trade detail) cap their content at
  720dp and centre it instead of stretching edge to edge.
- **Phones:** unchanged.

## Backend integration

This mobile client integrates with the Amana backend API described in the monorepo documentation.

## Notes

- The mobile app uses the same backend authentication and trade services as the web application.
- Payloads are optimized for low-bandwidth mobile environments.
- Secure token storage prevents credentials from being logged or exposed.

## Environment variables

The app validates `EXPO_PUBLIC_*` variables at startup via
[`src/config/env.ts`](src/config/env.ts). Variables are inlined at build time
by the Expo bundler, so a missing value cannot be patched at runtime — the
issue surfaces the moment the binary starts.

**Validation behaviour:** `validateMobileEnv()` is called once near the top of
`App.tsx` before the first render. It **never throws** — a boot-time throw
shows the React Native red-screen, which is worse than a visible console
warning. Missing required variables are logged to `console.error` with an
actionable list of exactly which variables to set, then the app continues with
degraded functionality. All test coverage lives in
[`src/config/__tests__/env.test.ts`](src/config/__tests__/env.test.ts).

### Variable reference

| Variable | Purpose | Accepted values | Failure mode when unset / invalid |
|---|---|---|---|
| `EXPO_PUBLIC_API_URL` | Backend API base URL — all API calls use this as the root | Any valid URL, e.g. `http://localhost:4000` | **Hard error (required):** `validateMobileEnv()` logs a `console.error` report and returns `false`. Every API call fails. App starts but is non-functional. |
| `EXPO_PUBLIC_API_VERSION_PREFIX` | Version prefix prepended to consumer-facing API paths | `/api/v1` (default) or empty string to use legacy aliases | **Graceful fallback:** defaults to `/api/v1` when unset or empty. Admin and health endpoints are never versioned and are unaffected. Setting this to empty is deprecated and triggers legacy-alias routing. |
| `EXPO_PUBLIC_ANALYTICS_ENABLED` | Enable/disable analytics event tracking | `true` / `false` | **Disabled with warning:** analytics is silently disabled; no crash, no data loss. |
| `EXPO_PUBLIC_STELLAR_NETWORK` | Stellar network for wallet and contract operations | `testnet` or `public` | **Hard error (required):** `validateMobileEnv()` logs a `console.error` report and returns `false`. All wallet operations (deposit, release, dispute) fail. App starts but cannot interact with the chain. |
| `EXPO_PUBLIC_PUSH_PROVIDER` | Push notification transport | `expo` or `firebase` | **Disabled with warning:** push notifications are skipped; no crash. The app functions normally for all non-notification flows. |
| `EXPO_PUBLIC_CRASH_REPORTING_ENABLED` | Enable crash/error reporting | `true` / `false` | **Disabled with warning:** crash reporting stays off. Defaults to `false`, so leaving it unset is the safe default. |
| `EXPO_PUBLIC_CRASH_REPORT_URL` | Endpoint for crash report uploads | Any valid URL | **Disabled with warning:** crash reporting is disabled when this is unset or empty, even if `EXPO_PUBLIC_CRASH_REPORTING_ENABLED=true`. A bad URL must not crash startup — the reporter catches transport errors and logs them. |
| `EXPO_PUBLIC_UPDATE_CHECK_URL` | URL of the JSON update-check manifest | Any valid URL | **Disabled with warning:** in-app update prompts are skipped when unset or empty. The app continues to function on its installed version. |

### Fatal vs. graceful failures at a glance

| Failure type | Variables | Observed behaviour |
|---|---|---|
| **Fatal (required, missing)** | `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_STELLAR_NETWORK` | `console.error` with actionable report; `validateMobileEnv()` returns `false`; app starts but is non-functional |
| **Graceful (optional, defaulted)** | `EXPO_PUBLIC_API_VERSION_PREFIX` | Falls back to `/api/v1`; no warning |
| **Graceful (optional, disabled)** | `EXPO_PUBLIC_ANALYTICS_ENABLED`, `EXPO_PUBLIC_PUSH_PROVIDER`, `EXPO_PUBLIC_CRASH_REPORTING_ENABLED`, `EXPO_PUBLIC_CRASH_REPORT_URL`, `EXPO_PUBLIC_UPDATE_CHECK_URL` | Feature disabled silently; app continues normally |

> **Note:** a bad `EXPO_PUBLIC_API_URL` (present but malformed) does **not**
> crash startup. `validateMobileEnv()` only checks for missing or empty values
> at startup; URL format validation happens at the point of the first API call,
> where the network layer returns an error that the app surfaces to the user
> gracefully.
