# Testing Infrastructure

This document describes the testing setup for the frontend application.

## Installed Dependencies

### Testing Libraries
- **jest**: JavaScript testing framework
- **jest-environment-jsdom**: DOM environment for Jest to test React components
- **@types/jest**: TypeScript type definitions for Jest

### React Testing
- **@testing-library/react**: React component testing utilities
- **@testing-library/jest-dom**: Custom Jest matchers for DOM assertions
- **@testing-library/user-event**: User interaction simulation

### Property-Based Testing
- **fast-check**: Property-based testing library for generating test cases

## Configuration

### Jest Configuration (`jest.config.ts`)
- Uses Next.js Jest configuration for seamless integration
- Test environment: jsdom (for DOM testing)
- Coverage provider: v8
- Module name mapping: `@/*` maps to `src/*`
- Setup file: `jest.setup.ts`

### Jest Setup (`jest.setup.ts`)
- Imports `@testing-library/jest-dom` for custom matchers
- Provides matchers like `toBeInTheDocument()`, `toHaveClass()`, etc.

## Running Tests

```bash
# Run all tests
npm test

# Run tests in watch mode
npm run test:watch

# Run tests with coverage report
npm run test:coverage
```

## Writing Tests

### Visual Regression Tests
Visual snapshot tests live under `tests/visual` and are executed with Playwright.

- `npm run test:visual` runs the snapshot suite.
- `npm run test:visual:update` refreshes failing snapshots after intentional UI changes.

Snapshot tests are structured for both mobile and desktop viewports.

### Unit Tests
Place unit tests in `__tests__` directories next to the components:
```
src/components/Avatar/
├── Avatar.tsx
├── index.ts
└── __tests__/
    ├── Avatar.test.tsx
    └── Avatar.properties.test.tsx
```

### Property-Based Tests
Use fast-check for property-based testing:
```typescript
import fc from 'fast-check';
import { render } from '@testing-library/react';

it('should satisfy property X', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('xs', 'sm', 'md', 'lg', 'xl'),
      (size) => {
        const { container } = render(<Avatar alt="Test" size={size} />);
        // assertions here
      }
    ),
    { numRuns: 100 }
  );
});
```

## Best Practices

1. **Test file naming**: Use `.test.tsx` or `.test.ts` suffix
2. **Property tests**: Run minimum 100 iterations per test
3. **Descriptive names**: Use clear test descriptions
4. **Accessibility**: Test ARIA attributes and semantic HTML
5. **Coverage**: Aim for high coverage of component logic

## Admin Helper Modules

Admin/mediator pages keep their data-transformation and API-request-building
logic in plain, side-effect-free helper modules so it can be unit tested
without rendering a component tree:

- `src/app/mediator/disputes/helpers.ts` — `getMediatorAddresses` (parses the
  `NEXT_PUBLIC_MEDIATOR_WALLETS` allowlist, falling back to a dev default),
  `isMediatorAddress`, `formatDate`, and `formatAddress` (Stellar address
  truncation for list rows). Covered by
  `src/app/mediator/disputes/__tests__/helpers.test.ts`.
- `src/lib/api/disputes.ts` (`disputesApi.list`) and `src/lib/api/client.ts`
  (`createQueryString`) — build the query string/request payload for admin
  dispute-list fetches, omitting undefined/empty filters and always
  forwarding the caller's auth token. Covered by
  `src/lib/api/__tests__/disputes.test.ts` and
  `src/lib/api/__tests__/client.test.ts`.

When adding a new admin page, prefer extracting this kind of logic into a
sibling `helpers.ts` rather than defining it inline in the page component.

## Performance Budgets — Issue #330

Performance budgets are enforced in CI as a **blocking gate** in the Frontend Required Gate job. They prevent regressions from landing silently.

### Bundle size budgets

Budgets are declared in [`frontend/performance-budgets.json`](../performance-budgets.json). The file is the single source of truth — both the CI script and the PR comment workflow read from it.

| Route | Absolute gzip limit | Delta allowance |
|---|---|---|
| `trades` | 100 KiB | 5 KiB |
| `streams` | 100 KiB | 5 KiB |
| `vault` | 80 KiB | 5 KiB |
| `admin-audit` | 120 KiB | 10 KiB |
| `mediator-disputes` | 100 KiB | 5 KiB |
| _(global)_ | — | 10 KiB |

The enforcement script is `frontend/scripts/bundle-size-report.mjs`. It runs in two modes:

```bash
# Blocking check on the current build only (no baseline needed)
node scripts/bundle-size-report.mjs --budget-check .next

# Full comparison (generates PR comment report)
node scripts/bundle-size-report.mjs .next <base-build> report.json <sha> <base-sha>
```

CI fails (non-zero exit) when:
- The global gzip delta vs. the base branch exceeds `global.allowanceBytes` (10 KiB), or
- Any route's total gzip JS size exceeds its `absoluteGzipLimitBytes`.

### Lighthouse thresholds

Lighthouse CI is wired into the Frontend Required Gate as a blocking step. All three assertions use `"error"` severity so they fail the build.

| Metric | Threshold | Why |
|---|---|---|
| Largest Contentful Paint (LCP) | ≤ 2 500 ms | "Good" threshold per [web.dev/lcp](https://web.dev/articles/lcp) |
| Total Blocking Time (TBT) | ≤ 300 ms | "Good" threshold per [web.dev/tbt](https://web.dev/articles/tbt) |
| Cumulative Layout Shift (CLS) | ≤ 0.02 | "Good" threshold per [web.dev/cls](https://web.dev/articles/cls) |

Thresholds are set in [`frontend/lighthouserc.json`](../lighthouserc.json) and mirrored in `performance-budgets.json` (`lighthouse` key) for reference.

### Trade list render budget

`TradeListItem` is wrapped with `React.memo` (`TradeListItemMemo`) and all derived values (`truncatedAddress`, `shareUrl`) are memoized with `useMemo`. This guarantees that adding a single new trade to the list re-renders exactly one row, not the entire list.

The render-budget test lives at:
```
src/components/trade/__tests__/trade-list.render-budget.test.tsx
```

It uses a render-count spy to assert that:
- Appending one item triggers exactly 1 component call.
- Unrelated parent state changes (e.g. filter tab, toast state) trigger 0 component calls on existing rows.

Run it locally:

```bash
# From frontend/
pnpm test src/components/trade/__tests__/trade-list.render-budget.test.tsx --verbose
```
