import type { LayerSpecification, PropertyValueSpecification, StyleSpecification } from "maplibre-gl";
import { MAP_PALETTES, mapAccent, type MapPalette, type MapStyleTheme } from "./palette";

/**
 * The map base as a MapLibre style (delivery v2 plan §5.1), generated from the
 * palette: OpenFreeMap's vector tiles (OpenMapTiles schema, no key, fonts and
 * sprites from the same host), or the store's own raster tiles.
 */
export const OPENFREEMAP_HOST = "https://tiles.openfreemap.org";
export const OPENFREEMAP_ATTRIBUTION = "OpenFreeMap © OpenMapTiles Data from OpenStreetMap";

const REGULAR = ["Noto Sans Regular"];
const BOLD = ["Noto Sans Bold"];

/** A MapLibre expression (the style-spec type is not exported by maplibre-gl itself). */
type ExpressionSpecification = Extract<PropertyValueSpecification<number>, readonly unknown[]>;

export interface MapStyleInput {
  theme: MapStyleTheme;
  /** "openfreemap" draws vector tiles; "raster" draws `rasterTileUrl`. */
  source: "openfreemap" | "raster";
  /** The `{z}/{x}/{y}` template of the store's raster tiles. */
  rasterTileUrl?: string;
  rasterAttribution?: string;
  /** The store's brand colour, used for the accent only. */
  brand?: string | null;
}

const zoomWidth = (...stops: Array<[number, number]>): ExpressionSpecification =>
  ["interpolate", ["exponential", 1.4], ["zoom"], ...stops.flat()] as ExpressionSpecification;

const klass = (...names: string[]): ExpressionSpecification => ["match", ["get", "class"], names, true, false];

/**
 * A road's casing: its width plus `by` at every zoom stop. MapLibre allows
 * `["zoom"]` only as the input of a top-level interpolate or step, so a width
 * that interpolates on zoom is widened stop by stop, never wrapped in a "+".
 */
function widen(width: ExpressionSpecification, by: number): ExpressionSpecification {
  const [op, curve, input, ...stops] = width as unknown[];
  if (op !== "interpolate") return ["+", width, by] as ExpressionSpecification;
  return [op, curve, input, ...stops.map((value, i) => (i % 2 === 1 ? (value as number) + by : value))] as ExpressionSpecification;
}

function vectorLayers(p: MapPalette): LayerSpecification[] {
  const road = (
    id: string,
    filter: ExpressionSpecification,
    fill: string,
    casing: string,
    w: ExpressionSpecification,
    minzoom = 0,
  ): LayerSpecification[] => [
    {
      id: `${id}-casing`,
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom,
      filter,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": casing, "line-width": widen(w, 1.6) },
    },
    {
      id,
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom,
      filter,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": fill, "line-width": w },
    },
  ];
  const place = (
    id: string,
    names: string[],
    size: number | ExpressionSpecification,
    color: string,
    font: string[],
    minzoom = 0,
    maxzoom = 24,
  ): LayerSpecification => ({
    id,
    type: "symbol",
    source: "openmaptiles",
    "source-layer": "place",
    minzoom,
    maxzoom,
    filter: klass(...names),
    layout: { "text-field": ["get", "name"], "text-font": font, "text-size": size, "text-max-width": 8 },
    paint: { "text-color": color, "text-halo-color": p.halo, "text-halo-width": 1.5 },
  });
  return [
    { id: "background", type: "background", paint: { "background-color": p.land } },
    {
      id: "landcover-wood",
      type: "fill",
      source: "openmaptiles",
      "source-layer": "landcover",
      filter: klass("wood", "grass"),
      paint: { "fill-color": p.wood, "fill-opacity": 0.7 },
    },
    { id: "park", type: "fill", source: "openmaptiles", "source-layer": "park", paint: { "fill-color": p.park } },
    { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water", paint: { "fill-color": p.water } },
    {
      id: "waterway",
      type: "line",
      source: "openmaptiles",
      "source-layer": "waterway",
      paint: { "line-color": p.water, "line-width": zoomWidth([8, 0.6], [16, 3]) },
    },
    {
      id: "building",
      type: "fill",
      source: "openmaptiles",
      "source-layer": "building",
      minzoom: 14,
      paint: { "fill-color": p.building },
    },
    {
      id: "path",
      type: "line",
      source: "openmaptiles",
      "source-layer": "transportation",
      minzoom: 15,
      filter: klass("path", "track"),
      paint: { "line-color": p.path, "line-width": 1, "line-dasharray": [2, 1.5] },
    },
    ...road("road-service", klass("service"), p.roadMinorFill, p.roadMinorCasing, zoomWidth([14, 0.8], [18, 5]), 14),
    ...road("road-minor", klass("minor"), p.roadMinorFill, p.roadMinorCasing, zoomWidth([12, 0.8], [18, 9]), 12),
    ...road("road-tertiary", klass("tertiary"), p.roadFill, p.roadCasing, zoomWidth([11, 1], [18, 12]), 11),
    ...road("road-secondary", klass("secondary"), p.roadFill, p.roadCasing, zoomWidth([9, 1], [18, 14]), 9),
    ...road("road-primary", klass("primary"), p.roadFill, p.roadCasing, zoomWidth([7, 1], [18, 16]), 7),
    ...road("road-trunk", klass("trunk", "motorway"), p.roadFill, p.roadCasing, zoomWidth([5, 1], [18, 18])),
    {
      id: "boundary",
      type: "line",
      source: "openmaptiles",
      "source-layer": "boundary",
      filter: ["<=", ["get", "admin_level"], 4],
      paint: { "line-color": p.boundary, "line-width": 1, "line-dasharray": [3, 2] },
    },
    {
      id: "water-name",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "water_name",
      layout: { "text-field": ["get", "name"], "text-font": REGULAR, "text-size": 12, "text-max-width": 6 },
      paint: { "text-color": p.waterLabel, "text-halo-color": p.water, "text-halo-width": 1.2 },
    },
    {
      id: "road-name",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "transportation_name",
      minzoom: 13,
      layout: {
        "text-field": ["get", "name"],
        "text-font": REGULAR,
        "text-size": zoomWidth([13, 10], [18, 13]),
        "symbol-placement": "line",
      },
      paint: { "text-color": p.labelMuted, "text-halo-color": p.halo, "text-halo-width": 1.5 },
    },
    {
      id: "poi",
      type: "symbol",
      source: "openmaptiles",
      "source-layer": "poi",
      minzoom: 15,
      filter: klass("hospital", "fuel"),
      layout: { "text-field": ["get", "name"], "text-font": REGULAR, "text-size": 11, "text-max-width": 7, "text-anchor": "top" },
      paint: { "text-color": p.labelMuted, "text-halo-color": p.halo, "text-halo-width": 1.5 },
    },
    place("place-neighbourhood", ["suburb", "neighbourhood", "quarter"], 11, p.labelMuted, REGULAR, 12),
    place("place-village", ["village", "hamlet"], zoomWidth([9, 11], [15, 14]), p.labelMuted, REGULAR, 9),
    place("place-town", ["town"], zoomWidth([6, 12], [14, 16]), p.label, REGULAR, 6),
    place("place-city", ["city"], zoomWidth([4, 13], [12, 20]), p.label, BOLD, 4),
    place("place-region", ["state", "province"], 12, p.labelMuted, REGULAR, 4, 8),
    place("place-country", ["country"], zoomWidth([1, 11], [6, 18]), p.label, BOLD, 1, 7),
  ];
}

function rasterLayers(input: MapStyleInput, p: MapPalette): LayerSpecification[] {
  return [
    { id: "background", type: "background", paint: { "background-color": p.land } },
    // A raster base is a light picture; the dark map dims it instead of repainting it.
    {
      id: "raster",
      type: "raster",
      source: "raster",
      paint: input.theme === "dark" ? { "raster-brightness-max": 0.45, "raster-saturation": -0.6 } : {},
    },
  ];
}

export function buildMapStyle(input: MapStyleInput): StyleSpecification {
  const palette = MAP_PALETTES[input.theme];
  const metadata = { "storify:theme": input.theme, "storify:accent": mapAccent(input.theme, input.brand) };
  if (input.source === "raster" && input.rasterTileUrl) {
    return {
      version: 8,
      name: `Storify ${input.theme}`,
      metadata,
      sources: {
        raster: {
          type: "raster",
          tiles: [input.rasterTileUrl],
          tileSize: 256,
          maxzoom: 19,
          ...(input.rasterAttribution ? { attribution: input.rasterAttribution } : {}),
        },
      },
      layers: rasterLayers(input, palette),
    };
  }
  return {
    version: 8,
    name: `Storify ${input.theme}`,
    metadata,
    sources: {
      openmaptiles: { type: "vector", url: `${OPENFREEMAP_HOST}/planet`, attribution: OPENFREEMAP_ATTRIBUTION },
    },
    glyphs: `${OPENFREEMAP_HOST}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${OPENFREEMAP_HOST}/sprites/ofm_f384/ofm`,
    layers: vectorLayers(palette),
  };
}
