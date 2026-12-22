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

## Trade History Accessibility

Trade history tables should use captions and scoped column or row headers so assistive technology can identify the data. On narrow screens, provide an accessible alternative that keeps all trade information available without requiring horizontal scrolling.

## Getting Started

### Prerequisites

- Node.js 20+ with pnpm, through Corepack (`corepack enable`)
- A `.env.local` file configured for the frontend environment

### Install dependencies

```bash
corepack enable   # once per machine
cd frontend
pnpm install
```

### Environment

Copy the example env file and configure your runtime variables:

```bash
cp .env.example .env.local
```

### Run in development

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Build

```bash
pnpm build
```

### Start production server

```bash
pnpm start
```

### Linting

```bash
pnpm lint
```

### Tests

```bash
pnpm test
pnpm test:coverage
pnpm test:visual
```

### Visual regression tests

```bash
pnpm test:visual
pnpm test:visual:update
```

## Notes

- `app/` contains the Next.js application and page routing.
- `src/` contains shared components, hooks, and utilities.
- `public/` holds static assets and images.
- `playwright.config.ts` controls Playwright visual regression.

## Repository Scope

This frontend lives inside the `frontend/` folder of the innov8 monorepo. It serves as the UI for buyers, sellers, and mediators interacting with the backend API.

If you are consuming the backend API, point the frontend environment configuration to the correct backend endpoint.
