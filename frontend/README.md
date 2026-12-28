# 🌾 innov8 Frontend

The official Next.js web application for **innov8**, a decentralized escrow protocol designed to secure agricultural trade across different regions.

innov8 eliminates the "Trust Gap" between buyers and sellers using Soroban Smart Contracts on the Stellar network, ensuring fair trade even when parties are hundreds of miles apart.

## About innov8

**innov8** provides a programmable safety net for regional commodity trading:

- **Smart Escrow**: Secure funds holding using cNGN/stablecoins on the Stellar network
- **Dynamic Loss Sharing**: Negotiable risk-sharing ratios (e.g., 50/50, 70/30) for handling transit accidents
- **Proof-of-Delivery (PoD)**: Mandatory video-based verification involving buyer and driver
- **Automated Settlement**: Flat 1% platform fee deducted upon successful trade completion
- **Volatility Protection**: Stellar Path Payments allow users to pay in local currency (NGN) while locking value in cNGN

## Frontend Responsibilities

This folder is the user-facing interface for buyers, sellers, and mediators interacting with the innov8 escrow protocol.

## Features

- Next.js 16 App Router
- React 19 UI components
- Tailwind CSS styling
- Playwright visual regression testing
- Jest unit/integration testing
- Stellar wallet integration via Freighter
- Privacy-first analytics instrumentation

## PWA Service Worker & Offline Fallback

The app registers `/sw.js` from `src/components/RegisterSW.tsx` using the lifecycle in `src/lib/register-sw.ts`:

1. Registration runs once the page has loaded (or immediately if the document is already complete) and is a no-op in unsupported browsers.
2. On install, the worker precaches the shell, manifest, and `/offline.html`. It does **not** call `skipWaiting()` automatically, so updated builds wait until the user chooses to apply them.
3. When an installed worker is waiting and a page is already controlled, `RegisterSW` shows an accessible "Update available" prompt with **Reload to update** and **Later**.
4. **Reload to update** posts `{ type: "SKIP_WAITING" }` to the waiting worker; after activation the browser emits `controllerchange` and the page reloads onto the new version. **Later** dismisses the prompt without activating the waiting worker.
5. During offline navigation (`request.mode === "navigate"`), the worker serves a cached copy of the requested page when available, otherwise `/offline.html`, instead of a browser/network error. API caching remains network-first with the existing TTL behavior.
6. `src/hooks/useOfflineBanner.ts` builds on `useOffline` to expose `status`, `showBanner`, and banner copy for offline/reconnecting states.

## Trade History Accessibility

Trade history tables should use captions and scoped column or row headers so assistive technology can identify the data. On narrow screens, provide an accessible alternative that keeps all trade information available without requiring horizontal scrolling.

## Getting Started

### Prerequisites

- Node.js 20+ / npm
- A `.env.local` file configured for the frontend environment

### Install dependencies

```bash
cd frontend
npm install
```

### Environment

Copy the example env file and configure your runtime variables:

```bash
cp .env.example .env.local
```

### Run in development

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Build

```bash
npm run build
```

### Start production server

```bash
npm run start
```

### Linting

```bash
npm run lint
```

### Tests

```bash
npm test
npm run test:coverage
npm run test:visual
```

### Visual regression tests

```bash
npm run test:visual
npm run test:visual:update
```

## Notes

- `app/` contains the Next.js application and page routing.
- `src/` contains shared components, hooks, and utilities.
- `public/` holds static assets and images.
- `playwright.config.ts` controls Playwright visual regression.

## Repository Scope

This frontend lives inside the `frontend/` folder of the innov8 monorepo. It serves as the UI for buyers, sellers, and mediators interacting with the backend API.

If you are consuming the backend API, point the frontend environment configuration to the correct backend endpoint.
