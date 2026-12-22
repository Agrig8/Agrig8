import { useWindowDimensions } from 'react-native';
import { BREAKPOINTS, LAYOUT } from '../constants/theme';

export type LayoutClass = 'phone' | 'tablet' | 'wide';

/** OS text scale from which side-by-side content stacks (issue #345). */
export const LARGE_TEXT_SCALE = 1.5;

/** Classify a window width against {@link BREAKPOINTS} (#270). */
export function layoutClassFor(width: number): LayoutClass {
  if (width >= BREAKPOINTS.wide) return 'wide';
  if (width >= BREAKPOINTS.tablet) return 'tablet';
  return 'phone';
}

/**
 * Responsive layout helpers (#270).
 *
 * - `isTwoColumn`: list/detail screens show both panes side by side.
 * - `contentStyle`: caps single-column content at a readable width and
 *   centres it, so forms and detail views do not stretch edge to edge.
 * - `isLargeText`: the OS text size is big enough that side-by-side content
 *   should stack instead of being squeezed or clipped (issue #345).
 */
export function useResponsiveLayout() {
  const { width, fontScale } = useWindowDimensions();
  const layout = layoutClassFor(width);
  const isTwoColumn = width >= BREAKPOINTS.twoColumn;
  return {
    width,
    isLargeText: fontScale >= LARGE_TEXT_SCALE,
    layout,
    isTwoColumn,
    listPaneWidth: isTwoColumn ? Math.round(Math.min(Math.max(width * LAYOUT.listPaneRatio, LAYOUT.listPaneMin), LAYOUT.listPaneMax)) : width,
    contentStyle:
      layout === 'phone'
        ? undefined
        : ({ width: '100%', maxWidth: LAYOUT.maxContentWidth, alignSelf: 'center' } as const),
  };
}
