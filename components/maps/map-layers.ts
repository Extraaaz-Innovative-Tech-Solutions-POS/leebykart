import type { LayerSpecification, PropertyValueSpecification } from "maplibre-gl";
import {
  CLUSTER_THRESHOLD,
  JOB_STATUS_COLORS,
  JOB_STATUS_FALLBACK_COLOR,
  RIDER_LIVE_COLOR,
  RIDER_STALE_COLOR,
  type MapData,
  type MapLayerKind,
} from "./map-types";

/**
 * The layers `MapCanvas` puts on top of the base map (plan §5.2), kept apart
 * from React so they can be tested against a stand-in for the map. Every layer
 * is added after the base style has loaded, and added again after the theme
 * swaps the style, since a new style takes its layers with it.
 */
type Expression = Extract<PropertyValueSpecification<number>, readonly unknown[]>;

/** The slice of a MapLibre map the layers need. */
export interface LayerHost {
  getSource(id: string): unknown;
  addSource(id: string, source: Record<string, unknown>): unknown;
  removeSource(id: string): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: LayerSpecification): unknown;
  removeLayer(id: string): unknown;
  hasImage(id: string): boolean;
  addImage(id: string, image: unknown, options?: { sdf?: boolean }): unknown;
  getStyle(): { glyphs?: string } | undefined;
}

interface SourceHandle {
  setData(data: unknown): void;
}

export const KINDS: MapLayerKind[] = ["zones", "routes", "branches", "jobs", "riders"];
export const sourceId = (kind: MapLayerKind) => `storify-${kind}`;
export const ARROW_IMAGE = "storify-rider-arrow";

/** Ids of the layers a click or hover can hit, per kind. */
export function interactiveLayerIds(kind: MapLayerKind): string[] {
  switch (kind) {
    case "zones":
      return ["storify-zones-fill"];
    case "routes":
      return ["storify-routes-line"];
    case "branches":
      return ["storify-branches-dot"];
    case "jobs":
      return ["storify-jobs-dot", "storify-jobs-clusters"];
    case "riders":
      return ["storify-riders-arrow", "storify-riders-clusters"];
  }
}

const statusColor: Expression = [
  "match",
  ["get", "status"],
  ...Object.entries(JOB_STATUS_COLORS).flat(),
  JOB_STATUS_FALLBACK_COLOR,
] as unknown as Expression;

const isPoint: Expression = ["!", ["has", "point_count"]];
const isCluster: Expression = ["has", "point_count"];

function clusterLayers(kind: "riders" | "jobs", color: string, glyphs: boolean): LayerSpecification[] {
  const source = sourceId(kind);
  return [
    {
      id: `${source}-clusters`,
      type: "circle",
      source,
      filter: isCluster,
      paint: {
        "circle-color": color,
        "circle-opacity": 0.9,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2,
        "circle-radius": ["step", ["get", "point_count"], 14, 10, 18, 50, 24] as Expression,
      },
    },
    ...(glyphs
      ? ([
          {
            id: `${source}-cluster-count`,
            type: "symbol",
            source,
            filter: isCluster,
            layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 12 },
            paint: { "text-color": "#ffffff" },
          },
        ] as LayerSpecification[])
      : []),
  ];
}

function layersFor(kind: MapLayerKind, accent: string, clustered: boolean, glyphs: boolean, arrow: boolean): LayerSpecification[] {
  const source = sourceId(kind);
  switch (kind) {
    case "zones":
      return [
        {
          id: "storify-zones-fill",
          type: "fill",
          source,
          paint: { "fill-color": ["coalesce", ["get", "color"], accent] as Expression, "fill-opacity": 0.14 },
        },
        {
          id: "storify-zones-line",
          type: "line",
          source,
          paint: { "line-color": ["coalesce", ["get", "color"], accent] as Expression, "line-width": 2, "line-opacity": 0.85 },
        },
      ];
    case "routes":
      return [
        {
          id: "storify-routes-casing",
          type: "line",
          source,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#ffffff", "line-width": 8, "line-opacity": 0.9 },
        },
        {
          id: "storify-routes-line",
          type: "line",
          source,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": accent, "line-width": 5 },
        },
      ];
    case "branches":
      return [
        {
          id: "storify-branches-dot",
          type: "circle",
          source,
          paint: { "circle-color": "#111827", "circle-radius": 8, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 },
        },
      ];
    case "jobs":
      return [
        {
          id: "storify-jobs-dot",
          type: "circle",
          source,
          ...(clustered ? { filter: isPoint } : {}),
          paint: { "circle-color": statusColor, "circle-radius": 7, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 },
        },
        ...(clustered ? clusterLayers("jobs", "#374151", glyphs) : []),
      ];
    case "riders": {
      const color: Expression = ["case", ["==", ["get", "stale"], true], RIDER_STALE_COLOR, RIDER_LIVE_COLOR] as Expression;
      return [
        arrow
          ? {
              id: "storify-riders-arrow",
              type: "symbol",
              source,
              ...(clustered ? { filter: isPoint } : {}),
              layout: {
                "icon-image": ARROW_IMAGE,
                "icon-size": 0.5,
                "icon-rotate": ["coalesce", ["get", "heading"], 0] as Expression,
                "icon-rotation-alignment": "map",
                "icon-allow-overlap": true,
                "icon-ignore-placement": true,
              },
              paint: { "icon-color": color, "icon-opacity": ["case", ["==", ["get", "stale"], true], 0.65, 1] as Expression },
            }
          : {
              id: "storify-riders-arrow",
              type: "circle",
              source,
              ...(clustered ? { filter: isPoint } : {}),
              paint: { "circle-color": color, "circle-radius": 7, "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 },
            },
        ...(clustered ? clusterLayers("riders", "#0f766e", glyphs) : []),
      ] as LayerSpecification[];
    }
  }
}

const removeKind = (map: LayerHost, kind: MapLayerKind) => {
  const prefix = `storify-${kind}-`;
  for (const id of [
    ...interactiveLayerIds(kind),
    `${prefix}line`,
    `${prefix}casing`,
    `${prefix}cluster-count`,
  ]) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  if (map.getSource(sourceId(kind))) map.removeSource(sourceId(kind));
};

/**
 * Draws every collection the page gave: a layer is added the first time its
 * collection has features, its data is replaced after that, and riders and jobs
 * switch to clusters when they pass `CLUSTER_THRESHOLD` points (and back).
 * Returns which kinds are clustered now.
 */
export function syncMapLayers(
  map: LayerHost,
  data: MapData,
  accent: string,
  clustered: Partial<Record<MapLayerKind, boolean>>,
  arrowImage?: unknown,
): Partial<Record<MapLayerKind, boolean>> {
  const next: Partial<Record<MapLayerKind, boolean>> = {};
  const glyphs = Boolean(map.getStyle()?.glyphs);
  if (arrowImage && !map.hasImage(ARROW_IMAGE)) map.addImage(ARROW_IMAGE, arrowImage, { sdf: true });
  const arrow = map.hasImage(ARROW_IMAGE);

  for (const kind of KINDS) {
    const collection = data[kind];
    const count = collection?.features.length ?? 0;
    const wantClusters = (kind === "riders" || kind === "jobs") && count > CLUSTER_THRESHOLD;
    next[kind] = wantClusters;

    const existing = map.getSource(sourceId(kind)) as SourceHandle | undefined;
    if (existing && Boolean(clustered[kind]) === wantClusters && map.getLayer(interactiveLayerIds(kind)[0])) {
      existing.setData(collection ?? { type: "FeatureCollection", features: [] });
      continue;
    }
    if (existing) removeKind(map, kind);
    if (!collection || count === 0) continue;

    map.addSource(sourceId(kind), {
      type: "geojson",
      data: collection,
      ...(wantClusters ? { cluster: true, clusterRadius: 48, clusterMaxZoom: 14 } : {}),
    });
    for (const layer of layersFor(kind, accent, wantClusters, glyphs, arrow)) {
      map.addLayer(layer);
    }
  }
  return next;
}

/** A rider's arrow as a white SDF image, pointing up; the layer colours and turns it. Undefined where there is no canvas. */
export function createArrowImage(size = 64): ImageData | undefined {
  if (typeof document === "undefined") return undefined;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.fillStyle = "#ffffff";
    context.beginPath();
    context.moveTo(size / 2, size * 0.06);
    context.lineTo(size * 0.86, size * 0.9);
    context.lineTo(size / 2, size * 0.68);
    context.lineTo(size * 0.14, size * 0.9);
    context.closePath();
    context.fill();
    return context.getImageData(0, 0, size, size);
  } catch {
    return undefined;
  }
}
