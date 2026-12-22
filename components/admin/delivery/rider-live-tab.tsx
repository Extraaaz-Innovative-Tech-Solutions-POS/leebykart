"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { MapCanvas, type MapBase, type MapData } from "@/components/maps/map-canvas";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { apiClient, describeApiError } from "@/lib/api/client";
import type { RiderLiveView, RiderTrailView } from "@/lib/delivery/rider-live";

/** The answers as they arrive over JSON: dates are strings. */
type Json<T> = T extends Date
  ? string
  : T extends Array<infer U>
    ? Array<Json<U>>
    : T extends object
      ? { [K in keyof T]: Json<T[K]> }
      : T;
type LiveAnswer = Json<RiderLiveView>;
type TrailAnswer = Json<RiderTrailView>;

export const LIVE_POLL_MS = 10_000;

const WINDOWS = [
  { value: "1", label: "Last hour", hours: 1 },
  { value: "8", label: "Last 8 hours", hours: 8 },
  { value: "24", label: "Last 24 hours", hours: 24 },
  { value: "168", label: "Last 7 days", hours: 168 },
];

const STOP_LABEL = { pickup: "Pickup", customer: "Customer", return: "Return to branch" } as const;

const time = (iso: string) => new Date(iso).toLocaleString();

function minutesText(minutes: number): string {
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function mapBase(maps: LiveAnswer["maps"]): MapBase | null {
  if (maps.styleUrl) return { styleUrl: maps.styleUrl, ...(maps.styleUrlDark ? { styleUrlDark: maps.styleUrlDark } : {}) };
  if (maps.tileUrl) return { rasterTileUrl: maps.tileUrl, ...(maps.attribution ? { attribution: maps.attribution } : {}) };
  return null;
}

/**
 * A rider's Live tab (/admin/riders/[id], delivery v2 plan §5.4): the position,
 * heading and last seen, the open jobs with their next stops numbered in
 * order, the active route and the arrival times, and the trail of a chosen
 * window. Polled every 10 seconds while the tab and the page are in view; off
 * duty, the last known position is shown greyed with its time.
 */
export function RiderLiveTab() {
  const params = useParams<{ id?: string }>();
  const riderId = params?.id;
  const [windowHours, setWindowHours] = useState("8");
  const [live, setLive] = useState<LiveAnswer | null>(null);
  const [trail, setTrail] = useState<TrailAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!riderId) return;
    const hours = WINDOWS.find((entry) => entry.value === windowHours)?.hours ?? 8;
    const to = new Date();
    const from = new Date(to.getTime() - hours * 3_600_000);
    const [liveResult, trailResult] = await Promise.allSettled([
      apiClient.get<LiveAnswer>(`/api/admin/riders/${riderId}/live`),
      apiClient.get<TrailAnswer>(`/api/admin/riders/${riderId}/trail`, {
        query: { from: from.toISOString(), to: to.toISOString() },
      }),
    ]);
    if (liveResult.status === "fulfilled") {
      setLive(liveResult.value);
      setError(null);
    } else {
      setError(describeApiError(liveResult.reason, "The live view could not be loaded."));
    }
    if (trailResult.status === "fulfilled") setTrail(trailResult.value);
  }, [riderId, windowHours]);

  useEffect(() => {
    void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = window.setInterval(onVisible, LIVE_POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const base = live ? mapBase(live.maps) : null;
  const data = useMemo<MapData>(() => {
    if (!live) return {};
    const map: MapData = {};
    if (live.position) {
      map.riders = {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            id: live.riderId,
            geometry: { type: "Point", coordinates: [live.position.lng, live.position.lat] },
            properties: {
              id: live.riderId,
              ...(live.position.heading !== undefined ? { heading: live.position.heading } : {}),
              stale: !live.onDuty || !live.position.live,
            },
          },
        ],
      };
    }
    const located = live.stops.flatMap((stop) => (stop.point ? [{ stop, point: stop.point }] : []));
    if (located.length) {
      map.jobs = {
        type: "FeatureCollection",
        features: located.map(({ stop, point }) => ({
          type: "Feature" as const,
          id: stop.jobId,
          geometry: { type: "Point" as const, coordinates: [point.lng, point.lat] as [number, number] },
          properties: { id: stop.jobId, status: stop.status, label: String(stop.sequence) },
        })),
      };
    }
    const lines: NonNullable<MapData["routes"]>["features"] = [];
    if (live.route && live.route.path.length > 1) {
      lines.push({
        type: "Feature",
        id: "active-route",
        geometry: { type: "LineString", coordinates: live.route.path as Array<[number, number]> },
        properties: { id: "active-route", label: "Active route" },
      });
    }
    for (const entry of trail?.trails ?? []) {
      if (entry.points.length < 2) continue;
      lines.push({
        type: "Feature",
        id: `trail-${entry.jobId}`,
        geometry: { type: "LineString", coordinates: entry.points.map((point): [number, number] => [point.lng, point.lat]) },
        properties: { id: `trail-${entry.jobId}`, label: entry.orderNumber ? `Trail, order ${entry.orderNumber}` : "Trail" },
      });
    }
    if (lines.length) map.routes = { type: "FeatureCollection", features: lines };
    return map;
  }, [live, trail]);

  if (error && !live) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Live</CardTitle>
          <CardDescription role="alert">{error}</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  if (!live) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Live</CardTitle>
        </CardHeader>
        <CardContent>
          <Skeleton className="h-96 w-full" />
        </CardContent>
      </Card>
    );
  }

  const position = live.position;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Live</CardTitle>
            <select
              aria-label="Trail window"
              className="border-input bg-background h-9 rounded-md border px-2 text-sm"
              value={windowHours}
              onChange={(event) => setWindowHours(event.target.value)}
            >
              {WINDOWS.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </select>
          </div>
          <CardDescription>
            {live.tracking === "off"
              ? "This store does not track riders (Settings → Maps), so no position is kept."
              : position
                ? position.lastKnown || !live.onDuty
                  ? `Off duty. Last known position, ${time(position.at)}.`
                  : position.live
                    ? `Last seen ${time(position.at)}${position.heading !== undefined ? `, heading ${Math.round(position.heading)}°` : ""}.`
                    : `No position since ${time(position.at)}.`
                : "No position has been recorded for this rider yet."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {base ? (
            <div className="h-[28rem]">
              <MapCanvas base={base} data={data} label="Rider position, route and trail" className="h-full w-full rounded-lg" />
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              The map needs the store&apos;s map style. Open Settings → Maps and choose OpenFreeMap or a custom style; the
              job list stays available meanwhile.
            </p>
          )}
          {trail && live.tracking !== "off" ? (
            <p className="text-muted-foreground mt-2 text-xs">
              {trail.trails.length
                ? `Trail: ${trail.trails.length} job${trail.trails.length === 1 ? "" : "s"}, recorded while carrying.`
                : "No trail in this window. Positions are only recorded while a parcel is carried."}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Stops</CardTitle>
          <CardDescription>
            {live.route
              ? `Next stop in ${minutesText(Math.round(live.route.durationSeconds / 60))}, ${(live.route.distanceMeters / 1000).toFixed(1)} km.`
              : (live.routeNote ?? (live.stops.length ? "No active route." : "No open jobs."))}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="space-y-3">
            {live.stops.map((stop) => (
              <li key={stop.jobId} className="flex items-start gap-3">
                <span className="bg-primary text-primary-foreground flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                  {stop.sequence}
                </span>
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{stop.orderNumber ? `Order ${stop.orderNumber}` : "Order"}</span>
                    <Badge variant="secondary">{STOP_LABEL[stop.stop]}</Badge>
                  </div>
                  <div className="text-muted-foreground">
                    {stop.etaMinutes !== undefined && stop.etaAt
                      ? `${stop.estimated ? "About " : ""}${minutesText(stop.etaMinutes)}, ${new Date(stop.etaAt).toLocaleTimeString()}`
                      : stop.point
                        ? "No estimate yet"
                        : "No map point for this stop"}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
