/**
 * The shopper app's theme (Online Store → Mobile App → Themes): the colour
 * mode it opens in and the colours of its design tokens, sent to the app in
 * GET /config. The token names and the app's own colours are the app's
 * (src/global.css, src/theme/tokens.ts in the app's repository): a token the
 * merchant leaves alone keeps the app's colour.
 *
 * Pure — the admin editor, the phone preview and /config all read it.
 */

export const APP_COLOR_TOKENS = [
  "background",
  "surface",
  "surface-alt",
  "foreground",
  "muted",
  "border",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "neutral-strong",
  "neutral-strong-foreground",
  "accent",
  "accent-foreground",
  "link",
  "rating",
  "sale",
  "promo",
  "danger",
  "success",
  "warning",
  "scrim",
  "on-scrim",
  "logo-tile",
  "wash-account-top",
  "wash-account-middle",
  "wash-account-bottom",
  "wash-profile-top",
  "wash-profile-middle",
  "wash-profile-bottom",
] as const;

export type AppColorToken = (typeof APP_COLOR_TOKENS)[number];

/**
 * The tokens as the Themes editor groups them, each with what it paints in
 * the app (English; the editor looks the words up by `admin.appTheme.*`).
 */
export const APP_THEME_GROUPS: readonly {
  key: string;
  title: string;
  tokens: readonly { token: AppColorToken; label: string }[];
}[] = [
  {
    key: "surfaces",
    title: "Surfaces",
    tokens: [
      { token: "background", label: "Page" },
      { token: "surface", label: "Cards and bars" },
      { token: "surface-alt", label: "Picture wells and quiet fills" },
      { token: "border", label: "Lines and outlines" },
    ],
  },
  {
    key: "text",
    title: "Text",
    tokens: [
      { token: "foreground", label: "Text" },
      { token: "muted", label: "Secondary text" },
      { token: "link", label: "Links and counts" },
    ],
  },
  {
    key: "buttons",
    title: "Buttons and brand",
    tokens: [
      { token: "primary", label: "Main button and active tab" },
      { token: "primary-foreground", label: "Text on the main button" },
      { token: "accent", label: "Pay, buy and sign-in buttons" },
      { token: "accent-foreground", label: "Text on those buttons" },
      { token: "secondary", label: "Secondary button" },
      { token: "secondary-foreground", label: "Text on the secondary button" },
      { token: "neutral-strong", label: "Dark button beside a coloured one" },
      { token: "neutral-strong-foreground", label: "Text on that button" },
    ],
  },
  {
    key: "status",
    title: "Prices and status",
    tokens: [
      { token: "sale", label: "Sale price" },
      { token: "promo", label: "Promotions" },
      { token: "rating", label: "Rating stars" },
      { token: "success", label: "Success" },
      { token: "warning", label: "Warning" },
      { token: "danger", label: "Errors" },
    ],
  },
  {
    key: "overlays",
    title: "Over pictures",
    tokens: [
      { token: "scrim", label: "Darkening over pictures" },
      { token: "on-scrim", label: "Text over pictures" },
      { token: "logo-tile", label: "Logo tiles" },
    ],
  },
  {
    key: "wash",
    title: "Account and profile backgrounds",
    tokens: [
      { token: "wash-account-top", label: "Account, top" },
      { token: "wash-account-middle", label: "Account, middle" },
      { token: "wash-account-bottom", label: "Account, bottom" },
      { token: "wash-profile-top", label: "Profile, top" },
      { token: "wash-profile-middle", label: "Profile, middle" },
      { token: "wash-profile-bottom", label: "Profile, bottom" },
    ],
  },
];

export type AppThemeMode = "light" | "dark";

export type AppTokenColors = Partial<Record<AppColorToken, string>>;

/** The app's own colours, per mode — what a token shows until it is set. */
export const APP_DEFAULT_COLORS: Record<AppThemeMode, Record<AppColorToken, string>> = {
  light: {
    background: "#f6f6f6",
    surface: "#ffffff",
    "surface-alt": "#ebebeb",
    foreground: "#252525",
    muted: "#666666",
    border: "#e0e0e0",
    primary: "#252525",
    "primary-foreground": "#ffffff",
    secondary: "#e4e4e4",
    "secondary-foreground": "#252525",
    "neutral-strong": "#374151",
    "neutral-strong-foreground": "#ffffff",
    accent: "#1f5eff",
    "accent-foreground": "#ffffff",
    link: "#5b57ff",
    rating: "#ffa159",
    sale: "#d42a30",
    promo: "#ffbf97",
    danger: "#d42a30",
    success: "#15803d",
    warning: "#b45309",
    scrim: "#000000",
    "on-scrim": "#ffffff",
    "logo-tile": "#ffffff",
    "wash-account-top": "#59a3ed",
    "wash-account-middle": "#aad0f6",
    "wash-account-bottom": "#e8f1f9",
    "wash-profile-top": "#769deb",
    "wash-profile-middle": "#c6c9f2",
    "wash-profile-bottom": "#f1eff9",
  },
  dark: {
    background: "#2f2f2f",
    surface: "#4a4a4a",
    "surface-alt": "#3c3c3c",
    foreground: "#ffffff",
    muted: "#bdbdbd",
    border: "#5a5a5a",
    primary: "#1c1c1c",
    "primary-foreground": "#ffffff",
    secondary: "#5c5c5c",
    "secondary-foreground": "#ffffff",
    "neutral-strong": "#6b7280",
    "neutral-strong-foreground": "#ffffff",
    accent: "#2b6bff",
    "accent-foreground": "#ffffff",
    link: "#8e8cff",
    rating: "#ffa159",
    sale: "#ff6b6e",
    promo: "#8a5a3c",
    danger: "#ff6b6e",
    success: "#3dd68c",
    warning: "#fbbf24",
    scrim: "#000000",
    "on-scrim": "#ffffff",
    "logo-tile": "#ffffff",
    "wash-account-top": "#1d314d",
    "wash-account-middle": "#242f40",
    "wash-account-bottom": "#2c3138",
    "wash-profile-top": "#232f52",
    "wash-profile-middle": "#2f2b49",
    "wash-profile-bottom": "#322f38",
  },
};

export interface AppThemeSettings {
  /** The mode the app opens in; "store" follows the website's. */
  mode: "store" | AppThemeMode;
  /** The tokens the merchant set, per mode. Absent tokens keep the app's. */
  colors: Record<AppThemeMode, AppTokenColors>;
}

export const DEFAULT_APP_THEME: AppThemeSettings = {
  mode: "store",
  colors: { light: {}, dark: {} },
};

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const TOKEN_NAMES = new Set<string>(APP_COLOR_TOKENS);

export function isAppColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value.trim());
}

function normalizeTokenColors(raw: unknown): AppTokenColors {
  if (!raw || typeof raw !== "object") return {};
  const colors: AppTokenColors = {};
  for (const [token, value] of Object.entries(raw)) {
    if (TOKEN_NAMES.has(token) && isAppColor(value)) {
      colors[token as AppColorToken] = value.trim().toLowerCase();
    }
  }
  return colors;
}

/** A stored (or submitted) theme, with anything unknown or malformed dropped. */
export function normalizeAppTheme(raw: unknown): AppThemeSettings {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const colors =
    source.colors && typeof source.colors === "object"
      ? (source.colors as Record<string, unknown>)
      : {};
  return {
    mode: source.mode === "light" || source.mode === "dark" ? source.mode : "store",
    colors: {
      light: normalizeTokenColors(colors.light),
      dark: normalizeTokenColors(colors.dark),
    },
  };
}

/**
 * Every token's colour in one mode as the app will draw it: the store's
 * brand on the two primary tokens (what /config's `brand` does), then the
 * merchant's own colours over the app's.
 */
export function resolveAppColors(
  theme: AppThemeSettings,
  mode: AppThemeMode,
  brand: { primary: string; primaryForeground: string },
): Record<AppColorToken, string> {
  return {
    ...APP_DEFAULT_COLORS[mode],
    primary: brand.primary,
    "primary-foreground": brand.primaryForeground,
    ...theme.colors[mode],
  };
}
