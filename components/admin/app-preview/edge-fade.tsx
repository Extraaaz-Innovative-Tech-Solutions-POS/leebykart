/**
 * A fade into the page's colour over the end of a row that scrolls sideways,
 * so the row reads as one that goes on. Put it after the row, inside a
 * relative box that holds the row alone.
 */
export function EdgeFade({ width = 32 }: { width?: number }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-y-0 end-0 bg-linear-to-r from-transparent to-(--ap-background) rtl:bg-linear-to-l"
      style={{ width }}
    />
  );
}

/** The class of a row that scrolls sideways with no scrollbar, as a phone's does. */
export const RAIL = "flex overflow-x-auto overscroll-x-contain scrollbar-hide";
