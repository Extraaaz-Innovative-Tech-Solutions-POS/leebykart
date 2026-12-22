import { contrastRatio } from "@/lib/theme-colors/contrast";

/**
 * The two palettes of the map base (delivery v2 plan §5.1): quiet and low in
 * saturation, so the pins and the route carry the colour. Every label colour
 * reads at WCAG AA (4.5:1) against the ground it is drawn on, and the labels'
 * halos are that ground, so a label stays readable on a road or a park too.
 */
export type MapStyleTheme = "light" | "dark";

export interface MapPalette {
  land: string;
  park: string;
  wood: string;
  water: string;
  building: string;
  roadFill: string;
  roadMinorFill: string;
  roadCasing: string;
  roadMinorCasing: string;
  path: string;
  boundary: string;
  /** Place and road names. */
  label: string;
  /** Quieter names: suburbs, roads, small places. */
  labelMuted: string;
  waterLabel: string;
  /** Halo behind every label. */
  halo: string;
  /** The default accent, for a store with no usable brand colour. */
  accent: string;
}

export const MAP_PALETTES: Record<MapStyleTheme, MapPalette> = {
  light: {
    land: "#f4f1ea",
    park: "#e1e9d4",
    wood: "#d8e3cb",
    water: "#b9d5e7",
    building: "#e8e3d8",
    roadFill: "#ffffff",
    roadMinorFill: "#fcfbf8",
    roadCasing: "#c4c0b6",
    roadMinorCasing: "#dad6cc",
    path: "#d2cdc1",
    boundary: "#b3aea2",
    label: "#33312d",
    labelMuted: "#55524b",
    waterLabel: "#1d4766",
    halo: "#f4f1ea",
    accent: "#2563eb",
  },
  dark: {
    land: "#1b2230",
    park: "#1f2a30",
    wood: "#1d2a2c",
    water: "#0a0e14",
    building: "#232c3b",
    roadFill: "#3b4658",
    roadMinorFill: "#2f3948",
    roadCasing: "#121824",
    roadMinorCasing: "#161d2a",
    path: "#33405a",
    boundary: "#4b5870",
    label: "#d7dde8",
    labelMuted: "#aab4c4",
    waterLabel: "#8db2d2",
    halo: "#1b2230",
    accent: "#60a5fa",
  },
};

/** The ground each label colour is drawn on. */
export function labelGrounds(palette: MapPalette): Array<{ name: string; foreground: string; background: string }> {
  return [
    { name: "label", foreground: palette.label, background: palette.halo },
    { name: "labelMuted", foreground: palette.labelMuted, background: palette.halo },
    { name: "waterLabel", foreground: palette.waterLabel, background: palette.water },
    { name: "label on park", foreground: palette.label, background: palette.park },
    { name: "labelMuted on park", foreground: palette.labelMuted, background: palette.park },
  ];
}

/**
 * The store's brand colour as the accent of the map (the route line): used as
 * it is when it stands out from the land at 3:1 (WCAG 1.4.11), otherwise the
 * palette's own accent, so a pale brand colour never draws a route that cannot
 * be seen.
 */
export function mapAccent(theme: MapStyleTheme, brand?: string | null): string {
  const palette = MAP_PALETTES[theme];
  if (brand && /^#[0-9a-f]{6}$/i.test(brand) && contrastRatio(brand, palette.land) >= 3) return brand.toLowerCase();
  return palette.accent;
}
