# Mobile accessibility checklist

Use this when you add or change a screen (issue #345). Copy the table, fill it in, and add
Jest checks for whatever can be tested without a device.

## What to check

| # | Check | How |
| --- | --- | --- |
| 1 | Every button, link and field has an accessible name | `accessibilityLabel` with words, not only an icon or emoji |
| 2 | Focus follows the visual order | React Native reads elements in render order, so keep the JSX in the order people see |
| 3 | Role and state are correct | `accessibilityRole`, plus `accessibilityState` for disabled, busy, checked or selected |
| 4 | Touch targets are at least 44 × 44 dp | `minHeight` / `minWidth`, never a fixed `height` on anything with text |
| 5 | Nothing is clipped at the largest OS text size | No fixed heights; stack content when `useResponsiveLayout().isLargeText` is true |
| 6 | Banner and error text has a contrast of at least 4.5:1 | Check the text colour against its background |

## Core screens

**Yes** means the code was checked against the item. **Device** means it still has to be
confirmed on a real phone.

| Screen | 1 Names | 2 Order | 3 Role, state | 4 Targets | 5 Large text | 6 Contrast | Jest |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Home | Yes | Yes | Yes | Yes | Device | No banner | No |
| Trade list | Yes | Yes | Yes | Yes | Device | Yes | No |
| Trade detail | Yes | Yes | Yes | Yes | Device | Yes | Names, order, state, sizes |
| Create trade | Yes | Yes | Yes | Yes | Device | Yes | Names, order, state |
| Wallet connect | Yes | Yes | Yes | Yes | Device | Yes | Names, order, state |
| Dispute detail | Yes | Yes | Yes | Yes | Device | No banner | No |
| Evidence capture | Yes | Yes | Yes | Yes | Device | Yes | Upload progress only |
| Admin trades batch | Yes | Yes | Yes | Yes | Device | Yes | Names, state, sizes |

Jest does not lay screens out, so it can only check that sizes are not fixed. It cannot
prove that text fits.

## Still to do on a device

Nobody has done these yet. For each screen above:

- [ ] VoiceOver on iOS: swipe through the screen and complete its main action.
- [ ] TalkBack on Android: the same.
- [ ] Largest text size on both: every action button is visible and readable.

## Known gaps

- Trade status badges use coloured text on a light tint of the same colour, which is below
  4.5:1 for most statuses. The status is also written out in words. Fixing it means choosing
  new brand colours.
- Screens not listed above have not been checked.
