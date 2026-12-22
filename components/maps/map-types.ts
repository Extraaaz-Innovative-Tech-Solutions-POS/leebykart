/** GeoJSON, as much of it as the map draws (RFC 7946; positions are `[longitude, latitude]`). */
export type Position = [number, number];
export interface Point {
  type: "Point";
  coordinates: Position;
}
export interface LineString {
  type: "LineString";
  coordinates: Position[];
}
export interface Polygon {
  type: "Polygon";
  coordinates: Position[][];
}
export interface MultiPolygon {
  type: "MultiPolygon";
  coordinates: Position[][][];
}
export interface Feature<G, P> {
  type: "Feature";
  id?: string | number;
  geometry: G;
  properties: P;
}
export interface FeatureCollection<G, P> {
  type: "FeatureCollection";
  features: Array<Feature<G, P>>;
}

/**
 * What `MapCanvas` draws (delivery v2 plan §5.2): plain GeoJSON, one collection
 * per kind of thing, so a page feeds it whatever its own API answered.
 */
export interface RiderProperties {
  id: string;
  /** Degrees clockwise from north; the arrow points where the rider is heading. */
  heading?: number;
  /** A position older than the store's freshness window draws muted. */
  stale?: boolean;
  label?: string;
}

export interface JobProperties {
  id: string;
  /** Colours the dot, see `JOB_STATUS_COLORS`. */
  status: string;
  label?: string;
}

export interface BranchProperties {
  id: string;
  label?: string;
}

export interface ZoneProperties {
  id: string;
  label?: string;
  /** A CSS colour for the zone; the accent when omitted. */
  color?: string;
}

export interface RouteProperties {
  id: string;
  label?: string;
}

export type RiderCollection = FeatureCollection<Point, RiderProperties>;
export type JobCollection = FeatureCollection<Point, JobProperties>;
export type BranchCollection = FeatureCollection<Point, BranchProperties>;
export type ZoneCollection = FeatureCollection<Polygon | MultiPolygon, ZoneProperties>;
export type RouteCollection = FeatureCollection<LineString, RouteProperties>;

export type MapLayerKind = "riders" | "jobs" | "branches" | "zones" | "routes";

export interface MapData {
  riders?: RiderCollection;
  jobs?: JobCollection;
  branches?: BranchCollection;
  zones?: ZoneCollection;
  routes?: RouteCollection;
}

/** The base map: the store's style pair, or a raster tile link (the Google path), never both. */
export type MapBase =
  | { styleUrl: string; styleUrlDark?: string }
  | { rasterTileUrl: string; attribution?: string };

/** Riders and jobs group into a count above this many points. */
export const CLUSTER_THRESHOLD = 50;

export const JOB_STATUS_COLORS: Record<string, string> = {
  pending: "#d97706",
  unassigned: "#d97706",
  offered: "#ca8a04",
  assigned: "#2563eb",
  accepted: "#2563eb",
  picked_up: "#7c3aed",
  in_transit: "#7c3aed",
  delivered: "#16a34a",
  failed: "#dc2626",
  cancelled: "#6b7280",
};
export const JOB_STATUS_FALLBACK_COLOR = "#6b7280";

export const RIDER_LIVE_COLOR = "#16a34a";
export const RIDER_STALE_COLOR = "#6b7280";

/** What a click on the map hit. */
export interface MapSelection {
  kind: MapLayerKind;
  properties: Record<string, unknown>;
  /** Where it was: the point itself, or where the click landed for a line or a zone. */
  position: Position;
}

export interface MapCanvasProps {
  base: MapBase;
  data?: MapData;
  /** "light" or "dark" to force one; by default the map follows the admin theme (the `dark` class on the page). */
  theme?: "light" | "dark";
  /** Where the map opens when there is nothing to fit to. */
  center?: Position;
  zoom?: number;
  /** Fit the view to the data the first time it has any. On by default. */
  fit?: boolean;
  /** A short name for the map, read by a screen reader. */
  label: string;
  className?: string;
  onSelect?: (selection: MapSelection) => void;
  /** A click that hits no feature. */
  onMapClick?: (position: Position) => void;
  /** Draggable points drawn above the layers. */
  handles?: readonly MapHandle[];
  /** Called with a handle's id and where it was dropped. */
  onHandleDrag?: (id: string, position: Position) => void;
  /** The view after the map stops moving (debounced), including the first fit. */
  onViewChange?: (bounds: MapBounds) => void;
  /** Flies the map to a point. Each new object is a new request, so the same point asked for twice flies twice. */
  focus?: MapFocus;
}

/** Where to fly the map to. */
export interface MapFocus {
  position: Position;
  /** The least zoom to arrive at; the map comes closer if it must, and never goes farther than it is. */
  zoom?: number;
}

/** The visible area, in degrees. */
export interface MapBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** A point the admin can drag (a zone corner, say). */
export interface MapHandle {
  id: string;
  position: Position;
  /** Short text on the handle, such as its number. */
  label?: string;
}

/** How long the map must be still before `onViewChange` fires. */
export const VIEW_CHANGE_DEBOUNCE_MS = 400;
