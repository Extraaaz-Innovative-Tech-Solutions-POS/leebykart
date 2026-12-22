/**
 * The phone the preview stands for. The app measures the window and its
 * slides to size some things (how large a slide's copy is, how wide a vendor
 * card is); the preview frame is this phone, so those sizes are known here.
 */
export const PHONE_WIDTH = 390;
/**
 * The time a block counts down from: the moment the preview was drawn, read
 * once per block. A function of its own because a render may not read the
 * clock inline, and this one is meant to — the phone counts from "now".
 */
export function previewNow(): number {
  return Date.now();
}

/** The page's width inside its 16px side margins (`px-4`). */
export const GUTTER_WIDTH = PHONE_WIDTH - 32;
/** The safe area above the content: an iPhone's status bar. */
export const STATUS_BAR_HEIGHT = 44;
/** The safe area below the content: an iPhone's home indicator. */
export const HOME_INDICATOR_HEIGHT = 34;
