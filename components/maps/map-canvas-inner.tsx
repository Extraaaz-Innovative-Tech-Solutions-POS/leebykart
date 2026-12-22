"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Map as MapLibreMap, MapMouseEvent, Marker as MapLibreMarker } from "maplibre-gl";
import { buildMapStyle } from "@/lib/maps/style/build";
import { ARROW_IMAGE, createArrowImage, interactiveLayerIds, KINDS, sourceId, syncMapLayers, type LayerHost } from "./map-layers";
import { VIEW_CHANGE_DEBOUNCE_MS, type MapBase, type MapCanvasProps, type MapData, type MapHandle, type MapLayerKind, type Position } from "./map-types";

/**
 * The map every admin page draws (delivery v2 plan §5.2). This file is the
 * lazy half: `map-canvas.tsx` loads it on the client only, and it loads
 * `maplibre-gl` itself on mount, so a page without a map pays for none of it.
 */
const DEFAULT_CENTER: Position = [0, 20];
const DEFAULT_ACCENT = "#2563eb";

type Mode = "light" | "dark";

const readMode = (): Mode => (document.documentElement.classList.contains("dark") ? "dark" : "light");

function subscribeToMode(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

/**
 * The store's own style route is read from the page's origin: the configured
 * public address (`www.` or not, another port in development) may be another
 * origin than the admin was opened on. Anyone else's style URL is kept.
 */
function sameOriginStyle(url: string): string {
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.pathname.startsWith("/api/maps/style/") ? `${parsed.pathname}${parsed.search}` : url;
  } catch {
    return url;
  }
}

function styleFor(base: MapBase, mode: Mode) {
  if ("styleUrl" in base) return sameOriginStyle(mode === "dark" ? (base.styleUrlDark ?? base.styleUrl) : base.styleUrl);
  return buildMapStyle({ theme: mode, source: "raster", rasterTileUrl: base.rasterTileUrl, rasterAttribution: base.attribution });
}

const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

function boundsOf(data: MapData): [Position, Position] | undefined {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const visit = (value: unknown): void => {
    if (!Array.isArray(value)) return;
    if (typeof value[0] === "number" && typeof value[1] === "number") {
      west = Math.min(west, value[0]);
      east = Math.max(east, value[0]);
      south = Math.min(south, value[1]);
      north = Math.max(north, value[1]);
      return;
    }
    value.forEach(visit);
  };
  for (const kind of KINDS) for (const feature of data[kind]?.features ?? []) visit(feature.geometry.coordinates);
  return Number.isFinite(west) ? [[west, south], [east, north]] : undefined;
}

const kindOfLayer = (id: string): MapLayerKind | undefined => KINDS.find((kind) => interactiveLayerIds(kind).includes(id));

function handleElement(handle: MapHandle): HTMLDivElement {
  const element = document.createElement("div");
  element.setAttribute("role", "button");
  element.setAttribute("aria-label", `Move point ${handle.label ?? handle.id}`);
  element.textContent = handle.label ?? "";
  element.style.cssText =
    "width:24px;height:24px;border-radius:9999px;background:#fff;border:2px solid #2563eb;color:#1e3a8a;font:600 11px/20px sans-serif;text-align:center;cursor:grab;box-shadow:0 1px 3px rgba(0,0,0,.4)";
  // A click on a handle is not a click on the map.
  element.addEventListener("click", (event) => event.stopPropagation());
  return element;
}

export default function MapCanvasInner({
  base,
  data,
  theme,
  center,
  zoom,
  fit = true,
  label,
  className,
  onSelect,
  onMapClick,
  handles,
  onHandleDrag,
  onViewChange,
  focus,
}: MapCanvasProps) {
  const adminMode = useSyncExternalStore(subscribeToMode, readMode, () => "light" as Mode);
  const mode = theme ?? adminMode;

  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const clustered = useRef<Partial<Record<MapLayerKind, boolean>>>({});
  const fitted = useRef(false);
  // What the map-level handlers read, so they never go stale.
  const live = useRef({ base, data, mode, fit, onSelect, onMapClick, handles, onHandleDrag, onViewChange });
  useEffect(() => {
    live.current = { base, data, mode, fit, onSelect, onMapClick, handles, onHandleDrag, onViewChange };
  });
  const markers = useRef(new Map<string, MapLibreMarker>());
  const MarkerClass = useRef<typeof MapLibreMarker | null>(null);
  const dragging = useRef(new Set<string>());
  const viewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncHandles = () => {
    const map = mapRef.current;
    const Marker = MarkerClass.current;
    if (!map || !Marker) return;
    const wanted = new Map((live.current.handles ?? []).map((handle) => [handle.id, handle]));
    for (const [id, marker] of markers.current) {
      if (!wanted.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    for (const [id, handle] of wanted) {
      const existing = markers.current.get(id);
      if (existing) {
        if (!dragging.current.has(id)) existing.setLngLat(handle.position);
        existing.getElement().textContent = handle.label ?? "";
        continue;
      }
      const marker = new Marker({ element: handleElement(handle), draggable: true }).setLngLat(handle.position).addTo(map);
      marker.on("dragstart", () => dragging.current.add(id));
      marker.on("dragend", () => {
        dragging.current.delete(id);
        const { lng, lat } = marker.getLngLat();
        live.current.onHandleDrag?.(id, [lng, lat]);
      });
      markers.current.set(id, marker);
    }
  };
  const drawn = useRef<{ base: MapBase; mode: Mode } | null>(null);
  // Set by "style.load", cleared by a style swap. Not `isStyleLoaded()`: that also waits for
  // tiles, so data that arrived while tiles loaded (or a 304 that changed nothing) was never drawn.
  const styleReady = useRef(false);

  const draw = () => {
    const map = mapRef.current;
    if (!map || !styleReady.current) return;
    const { data: current, fit: shouldFit } = live.current;
    const metadata = map.getStyle()?.metadata as { "storify:accent"?: string } | undefined;
    clustered.current = syncMapLayers(
      map as unknown as LayerHost,
      current ?? {},
      metadata?.["storify:accent"] ?? DEFAULT_ACCENT,
      clustered.current,
      map.hasImage(ARROW_IMAGE) ? undefined : createArrowImage(),
    );
    if (shouldFit && !fitted.current && current) {
      const bounds = boundsOf(current);
      if (bounds) {
        fitted.current = true;
        map.fitBounds(bounds, { padding: 56, maxZoom: 15, animate: !prefersReducedMotion() });
      }
    }
  };

  // Create the map once; load the library only now.
  useEffect(() => {
    let cancelled = false;
    const drawnMarkers = markers.current;
    let map: MapLibreMap | undefined;
    void import("maplibre-gl").then(({ Map, NavigationControl, Marker }) => {
      if (cancelled || !container.current) return;
      const first = live.current;
      map = new Map({
        container: container.current,
        style: styleFor(first.base, first.mode),
        center: center ?? DEFAULT_CENTER,
        zoom: zoom ?? (center ? 12 : 1.5),
        attributionControl: { compact: true },
      });
      mapRef.current = map;
      MarkerClass.current = Marker;
      drawn.current = { base: first.base, mode: first.mode };
      map.addControl(new NavigationControl({ showCompass: false }), "top-right");
      // A new style takes its layers with it, so every style load draws them again.
      map.on("style.load", () => {
        styleReady.current = true;
        draw();
      });
      map.on("click", (event: MapMouseEvent) => {
        const active = map as MapLibreMap;
        const layers = KINDS.flatMap(interactiveLayerIds).filter((id) => active.getLayer(id));
        const hit = layers.length ? active.queryRenderedFeatures(event.point, { layers })[0] : undefined;
        if (!hit) {
          live.current.onMapClick?.([event.lngLat.lng, event.lngLat.lat]);
          return;
        }
        const kind = kindOfLayer(hit.layer.id);
        if (!kind) return;
        const properties = (hit.properties ?? {}) as Record<string, unknown>;
        if (typeof properties.cluster_id === "number") {
          const source = active.getSource(sourceId(kind)) as { getClusterExpansionZoom?: (id: number) => Promise<number> } | undefined;
          const at = hit.geometry.type === "Point" ? (hit.geometry.coordinates as Position) : undefined;
          void source?.getClusterExpansionZoom?.(properties.cluster_id).then((next) => {
            if (at) active.easeTo({ center: at, zoom: next, animate: !prefersReducedMotion() });
          });
          return;
        }
        live.current.onSelect?.({
          kind,
          properties,
          position: hit.geometry.type === "Point" ? (hit.geometry.coordinates as Position) : [event.lngLat.lng, event.lngLat.lat],
        });
      });
      map.on("moveend", () => {
        if (viewTimer.current) clearTimeout(viewTimer.current);
        viewTimer.current = setTimeout(() => {
          viewTimer.current = null;
          const view = (map as MapLibreMap).getBounds();
          live.current.onViewChange?.({ west: view.getWest(), south: view.getSouth(), east: view.getEast(), north: view.getNorth() });
        }, VIEW_CHANGE_DEBOUNCE_MS);
      });
      syncHandles();
      map.on("mousemove", (event: MapMouseEvent) => {
        const active = map as MapLibreMap;
        const layers = KINDS.flatMap(interactiveLayerIds).filter((id) => active.getLayer(id));
        const over = layers.length > 0 && active.queryRenderedFeatures(event.point, { layers }).length > 0;
        active.getCanvas().style.cursor = over ? "pointer" : "";
      });
    });
    return () => {
      cancelled = true;
      if (viewTimer.current) clearTimeout(viewTimer.current);
      viewTimer.current = null;
      for (const marker of drawnMarkers.values()) marker.remove();
      drawnMarkers.clear();
      MarkerClass.current = null;
      mapRef.current = null;
      drawn.current = null;
      clustered.current = {};
      fitted.current = false;
      styleReady.current = false;
      map?.remove();
    };
    // The map is made once; later props are read through `live`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The admin theme (or a new base) swaps the style.
  const baseKey = "styleUrl" in base ? `${base.styleUrl}|${base.styleUrlDark ?? ""}` : base.rasterTileUrl;
  useEffect(() => {
    const map = mapRef.current;
    const was = drawn.current;
    if (!map || !was) return;
    if (was.mode === mode && was.base === base) return;
    drawn.current = { base, mode };
    clustered.current = {};
    styleReady.current = false;
    map.setStyle(styleFor(base, mode));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, baseKey]);

  // New data redraws the layers.
  useEffect(draw, [data]);

  // New handles move, add or remove the draggable points.
  useEffect(syncHandles, [handles]);

  // A new focus flies the map to its point; reduced motion jumps instead.
  useEffect(() => {
    const map = mapRef.current;
    if (!focus || !map) return;
    map.easeTo({ center: focus.position, zoom: Math.max(map.getZoom(), focus.zoom ?? 0), animate: !prefersReducedMotion() });
  }, [focus]);

  return (
    <div
      ref={container}
      role="region"
      aria-label={label}
      className={className ?? "h-full min-h-64 w-full overflow-hidden rounded-lg"}
    />
  );
}
