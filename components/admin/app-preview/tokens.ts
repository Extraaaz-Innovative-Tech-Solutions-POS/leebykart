import type { CSSProperties } from "react";
import {
  APP_DEFAULT_COLORS,
  type AppThemeMode,
  type AppTokenColors,
} from "@/lib/app-storefront/theme";

export type AppPreviewMode = AppThemeMode;

/**
 * The phone's colours become `--ap-<name>` on the preview's root, so the
 * admin's own `primary`, `muted` … never leak into it. The values are the
 * app's (lib/app-storefront/theme.ts): its own colours, the store's brand on
 * the two primary tokens, then the merchant's token colours over both —
 * the order the app applies them in (src/theme/use-theme.ts).
 */
const SHADOWS = {
  "shadow-float": "0 8px 24px rgb(0 0 0 / 0.1)",
  "shadow-bar": "0 -4px 16px rgb(0 0 0 / 0.06)",
  "shadow-button": "0 2px 8px rgb(0 0 0 / 0.12)",
  "shadow-card": "0 6px 16px rgb(0 0 0 / 0.08)",
} as const;

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB = /^rgba?\(\s*([^)]*)\)$/i;

/** The app's `isColor` (src/theme/color.ts): hex, `rgb()` and `rgba()` only. */
function isColor(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const color = value.trim();
  if (HEX.test(color)) return true;
  const rgb = RGB.exec(color)?.[1];
  if (!rgb) return false;
  const parts = rgb.split(/\s*[,/]\s*|\s+/).filter(Boolean);
  if (parts.length !== 3 && parts.length !== 4) return false;
  const channels = parts.slice(0, 3).map(Number);
  if (channels.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 255)) {
    return false;
  }
  const alpha = parts[3];
  if (alpha === undefined) return true;
  const a = alpha.endsWith("%") ? Number(alpha.slice(0, -1)) / 100 : Number(alpha);
  return Number.isFinite(a) && a >= 0 && a <= 1;
}

/**
 * The CSS variables of the phone's surface in one theme. A value the app
 * cannot read keeps the app's own colour.
 */
export function appSurfaceVars(
  mode: AppPreviewMode,
  brand: { primary: string; primaryForeground: string },
  tokenColors: AppTokenColors = {},
): CSSProperties {
  const colors: Record<string, string> = { ...APP_DEFAULT_COLORS[mode] };
  if (isColor(brand.primary)) colors.primary = brand.primary.trim();
  if (isColor(brand.primaryForeground)) colors["primary-foreground"] = brand.primaryForeground.trim();
  for (const [token, value] of Object.entries(tokenColors)) {
    if (isColor(value)) colors[token] = value.trim();
  }

  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(colors)) vars[`--ap-${name}`] = value;
  for (const [name, value] of Object.entries(SHADOWS)) vars[`--ap-${name}`] = value;
  // The app's `dark:` classes, as tokens: the preview's mode is a prop, not the admin's `.dark`.
  vars["--ap-card-rim"] = mode === "dark" ? colors.border : "transparent";
  vars["--ap-field"] = mode === "dark" ? colors["surface-alt"] : colors.surface;
  return vars as CSSProperties;
}
