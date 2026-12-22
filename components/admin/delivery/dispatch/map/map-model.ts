import type { JobCollection, MapData, RiderCollection, ZoneCollection } from "@/components/maps/map-types";
import type { DispatchMapSnapshot } from "@/lib/delivery/dispatch-map";

/** The dispatch map's answer as it arrives over JSON (dates are strings). */
export type MapJob = DispatchMapSnapshot["jobs"][number];
export type MapRider = Omit<DispatchMapSnapshot["riders"][number], "position"> & {
  position?: { lat: number; lng: number; accuracy?: number; heading?: number; at: string; live: boolean };
};
export type MapSnapshot = Omit<DispatchMapSnapshot, "riders"> & { riders: MapRider[] };

export interface MapFilters {
  branchId: string;
  zoneId: string;
  status: string;
  /** Riders seen within the freshness window only. */
  liveOnly: boolean;
}

export const NO_FILTERS: MapFilters = { branchId: "", zoneId: "", status: "", liveOnly: false };

/**
 * What the page has selected, in its query: `?job=<id>` and `?rider=<id>`.
 * The list and the map share them. With a job selected, the rider is the one
 * chosen for it; with none, the rider is the one whose card is open.
 */
export type SelectionParams = { job: string | null; rider: string | null };

export function readSelection(query: { get(name: string): string | null }): SelectionParams {
  return { job: query.get("job")?.trim() || null, rider: query.get("rider")?.trim() || null };
}

/** The query string with `patch` applied to the selection; a null clears one. */
export function withSelection(query: string, patch: Partial<SelectionParams>): string {
  const params = new URLSearchParams(query);
  for (const key of ["job", "rider"] as const) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (value) params.set(key, value);
    else params.delete(key);
  }
  return params.toString();
}

/**
 * Puts the selection in the address bar without asking the server for the
 * page again. The board is drawn on the server from its query string, so a
 * router navigation would re-read every view for a click on the map; the
 * list and the map read the selection through `useSearchParams`, which
 * follows `history.replaceState`.
 */
export function replaceSelection(patch: Partial<SelectionParams>): void {
  const query = withSelection(window.location.search, patch);
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
}

export function filterJobs(jobs: MapJob[], filters: MapFilters): MapJob[] {
  return jobs.filter(
    (job) =>
      (!filters.branchId || job.branchId === filters.branchId) &&
      (!filters.zoneId || job.zoneId === filters.zoneId) &&
      (!filters.status || job.status === filters.status),
  );
}

export function filterRiders(riders: MapRider[], filters: MapFilters): MapRider[] {
  return riders.filter(
    (rider) =>
      (!filters.branchId || rider.branchIds.includes(filters.branchId)) &&
      (!filters.zoneId || rider.zoneIds.includes(filters.zoneId)) &&
      (!filters.liveOnly || rider.position?.live === true),
  );
}

/** The layers `MapCanvas` draws (GeoJSON positions are `[longitude, latitude]`). */
export function toMapData(snapshot: MapSnapshot, filters: MapFilters): MapData {
  const riders: RiderCollection = {
    type: "FeatureCollection",
    features: filterRiders(snapshot.riders, filters).flatMap((rider) =>
      rider.position
        ? [
            {
              type: "Feature" as const,
              id: rider.id,
              geometry: { type: "Point" as const, coordinates: [rider.position.lng, rider.position.lat] as [number, number] },
              properties: {
                id: rider.id,
                label: rider.name,
                stale: !rider.position.live,
                ...(rider.position.heading !== undefined ? { heading: rider.position.heading } : {}),
              },
            },
          ]
        : [],
    ),
  };
  const jobs: JobCollection = {
    type: "FeatureCollection",
    features: filterJobs(snapshot.jobs, filters).flatMap((job) =>
      job.point
        ? [
            {
              type: "Feature" as const,
              id: job.id,
              geometry: { type: "Point" as const, coordinates: [job.point.lng, job.point.lat] as [number, number] },
              properties: { id: job.id, status: job.status, ...(job.orderNumber ? { label: job.orderNumber } : {}) },
            },
          ]
        : [],
    ),
  };
  const zones: ZoneCollection = {
    type: "FeatureCollection",
    features: snapshot.zones
      .filter((zone) => zone.polygon.length >= 3 && (!filters.zoneId || zone.id === filters.zoneId))
      .map((zone) => {
        // Stored as [lat, lng]; GeoJSON wants [lng, lat], and a ring ends where it starts.
        const ring = zone.polygon.map(([lat, lng]) => [lng, lat] as [number, number]);
        return {
          type: "Feature" as const,
          id: zone.id,
          geometry: { type: "Polygon" as const, coordinates: [[...ring, ring[0]]] },
          properties: { id: zone.id, label: zone.name, color: zone.color },
        };
      }),
  };
  return {
    riders,
    jobs,
    zones,
    branches: {
      type: "FeatureCollection",
      features: snapshot.branches
        .filter((branch) => !filters.branchId || branch.id === filters.branchId)
        .map((branch) => ({
          type: "Feature" as const,
          id: branch.id,
          geometry: { type: "Point" as const, coordinates: [branch.point.lng, branch.point.lat] as [number, number] },
          properties: { id: branch.id, label: branch.name },
        })),
    },
  };
}

/** Great-circle kilometres between two points. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Riders with a position, nearest first, for the job card's "offer to a nearby rider". */
export function nearbyRiders(job: MapJob, riders: MapRider[], limit = 5): Array<{ rider: MapRider; km: number }> {
  const point = job.point;
  if (!point) return [];
  return riders
    .flatMap((rider) => (rider.position ? [{ rider, km: distanceKm(point, rider.position) }] : []))
    .sort((a, b) => a.km - b.km)
    .slice(0, limit);
}

/** The statuses present among the jobs, for the filter and the legend. */
export function statusesOf(jobs: MapJob[]): string[] {
  return [...new Set(jobs.map((job) => job.status))].sort();
}

export const statusLabel = (status: string): string => {
  const words = status.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What a job is called on its card and in the lists. */
export const jobTitle = (job: MapJob): string => (job.orderNumber ? `Order ${job.orderNumber}` : "Delivery job");

/** How long ago a time was, in the coarsest unit that fits: "just now", "8 s ago", "5 min ago", "3 h ago", "2 d ago". */
export function agoLabel(at: string | number, now: number): string {
  const seconds = Math.max(0, Math.round((now - new Date(at).getTime()) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

/** What the full screen panel counts among the riders and jobs on show. */
export interface MapCounts {
  ridersLive: number;
  /** Riders whose last position is older than the freshness window. */
  ridersQuiet: number;
  ridersNoPosition: number;
  /** Open jobs by status, unassigned first. */
  jobs: Array<{ status: string; count: number }>;
  jobsNoPoint: number;
}

export function countsOf(riders: MapRider[], jobs: MapJob[]): MapCounts {
  const perStatus = new Map<string, number>();
  for (const job of jobs) perStatus.set(job.status, (perStatus.get(job.status) ?? 0) + 1);
  const unassignedFirst = (a: string, b: string) => Number(b === "unassigned") - Number(a === "unassigned") || a.localeCompare(b);
  return {
    ridersLive: riders.filter((rider) => rider.position?.live).length,
    ridersQuiet: riders.filter((rider) => rider.position && !rider.position.live).length,
    ridersNoPosition: riders.filter((rider) => !rider.position).length,
    jobs: [...perStatus.keys()].sort(unassignedFirst).map((status) => ({ status, count: perStatus.get(status) ?? 0 })),
    jobsNoPoint: jobs.filter((job) => !job.point).length,
  };
}

/** The panel's riders: live first, then quiet, then those with no position; by name within each. */
export function ridersForList(riders: MapRider[]): MapRider[] {
  const group = (rider: MapRider) => (rider.position?.live ? 0 : rider.position ? 1 : 2);
  return [...riders].sort((a, b) => group(a) - group(b) || a.name.localeCompare(b.name));
}

/** The panel's jobs: unassigned first, the rest as the server gave them (newest first). */
export function jobsForList(jobs: MapJob[]): MapJob[] {
  return [...jobs].sort((a, b) => Number(b.status === "unassigned") - Number(a.status === "unassigned"));
}

/** Past this many jobs and riders in one answer the fleet is large, and the map asks only for what is on screen. */
export const LARGE_FLEET = 400;

/** The view as `bbox=west,south,east,north`, rounded so a small pan does not make a new request. */
export function bboxParam(bounds: { west: number; south: number; east: number; north: number }): string {
  const round = (value: number) => (Math.round(value * 1000) / 1000).toString();
  return [bounds.west, bounds.south, bounds.east, bounds.north].map(round).join(",");
}

/** The map's url: whole when the fleet is small or the view is not known yet, the view's box otherwise. */
export function mapUrlFor(
  url: string,
  bounds: { west: number; south: number; east: number; north: number } | null,
  fleetSize: number,
): string {
  return bounds && fleetSize >= LARGE_FLEET ? `${url}?bbox=${bboxParam(bounds)}` : url;
}
