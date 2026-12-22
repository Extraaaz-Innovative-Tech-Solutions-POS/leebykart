"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { NumberInput } from "@/components/ui/number-input";
import type { Settings } from "@/components/admin/settings/types";
import { MapCanvas, type MapBase, type MapData, type MapHandle, type MapSelection } from "@/components/maps/map-canvas";
import { apiClient } from "@/lib/api/client";
import { DEFAULT_TILE_URL } from "@/lib/maps/defaults";
import type { IDeliveryZone } from "@/models/settings.model";
import { usePOSLocations } from "../use-pos-locations";

const ZONE_COLORS = ["#2563eb", "#16a34a", "#d97706", "#7c3aed", "#dc2626", "#0891b2"];

interface MapsFacts {
  styleUrl?: string;
  styleUrlDark?: string;
  tileUrl?: string;
  attribution?: string;
}

const baseOf = (maps: MapsFacts | null): MapBase | null => {
  if (!maps) return null;
  return maps.styleUrl
    ? { styleUrl: maps.styleUrl, ...(maps.styleUrlDark ? { styleUrlDark: maps.styleUrlDark } : {}) }
    : { rasterTileUrl: maps.tileUrl ?? DEFAULT_TILE_URL, ...(maps.attribution ? { attribution: maps.attribution } : {}) };
};

/** The zones as the map draws them: a closed ring of [longitude, latitude]; a zone with fewer than three points has no area yet. */
export function zonesToMapData(zones: readonly IDeliveryZone[]): MapData {
  const drawn = zones.filter((zone) => (zone.polygon?.length ?? 0) >= 3);
  return {
    zones: {
      type: "FeatureCollection",
      features: drawn.map((zone) => {
        const ring = zone.polygon.map(([lat, lng]) => [lng, lat] as [number, number]);
        return {
          type: "Feature" as const,
          id: zone.id,
          geometry: { type: "Polygon" as const, coordinates: [[...ring, ring[0]]] },
          properties: { id: zone.id, label: zone.name, color: zone.color },
        };
      }),
    },
  };
}

/** The selected zone's corners as draggable numbered handles; the id is `zoneId:index`. */
export function zoneHandles(zone: IDeliveryZone | null | undefined): MapHandle[] {
  return (zone?.polygon ?? []).map(([lat, lng], index) => ({ id: `${zone?.id}:${index}`, position: [lng, lat], label: String(index + 1) }));
}

const roundDegrees = (value: number) => Math.round(value * 1e6) / 1e6;

export const parseRules = (text: string): string[] =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

const newId = () => `zone-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Areas and address rules that decide which branch and rate serve an order.
 * Zones show on the admin map; the selected zone's points show as numbered
 * handles: drag one to move it, switch on "Draw on map" and click to add a
 * point, or edit the rows (latitude, longitude). The area fills in from the
 * third point.
 */
export function DeliveryZonesSection(props: {
  /** `zones` is not in the shared `Settings` type yet (Ask in the G3 note). */
  delivery: Settings["delivery"];
  updateField: (path: string, value: unknown) => void;
}) {
  const t = useTranslations("admin.settings.delivery.zones");
  const { delivery, updateField } = props;
  const zones = useMemo<IDeliveryZone[]>(() => delivery?.zones ?? [], [delivery?.zones]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [maps, setMaps] = useState<MapsFacts | null>(null);
  const locations = usePOSLocations(true);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .get<{ maps: MapsFacts }>("/api/maps/config")
      .then((data) => {
        if (!cancelled) setMaps(data?.maps ?? {});
      })
      .catch(() => {
        if (!cancelled) setMaps({});
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = zones.find((zone) => zone.id === selectedId) ?? null;
  const base = baseOf(maps);
  const data = useMemo(() => zonesToMapData(zones), [zones]);
  const handles = useMemo(() => zoneHandles(selected), [selected]);
  const branches = Array.isArray(locations) ? locations : [];

  const save = (next: IDeliveryZone[]) => updateField("delivery.zones", next);
  const patch = (changes: Partial<IDeliveryZone>) => {
    if (selected) save(zones.map((zone) => (zone.id === selected.id ? { ...zone, ...changes } : zone)));
  };
  const setPoint = (index: number, axis: 0 | 1, value: number | undefined) => {
    if (!selected || value === undefined) return;
    patch({
      polygon: selected.polygon.map((point, at): [number, number] =>
        at === index ? (axis === 0 ? [value, point[1]] : [point[0], value]) : point,
      ),
    });
  };
  const addPoint = () => {
    if (!selected) return;
    const last = selected.polygon[selected.polygon.length - 1];
    patch({ polygon: [...selected.polygon, last ? [last[0] + 0.005, last[1] + 0.005] : [0, 0]] });
  };
  const addZone = () => {
    const zone: IDeliveryZone = {
      id: newId(),
      name: t("defaultName", { n: zones.length + 1 }),
      branchId: null,
      color: ZONE_COLORS[zones.length % ZONE_COLORS.length],
      priority: 0,
      polygon: [],
      states: [],
      cities: [],
      postcodes: [],
    };
    save([...zones, zone]);
    setSelectedId(zone.id);
  };
  const removeZone = () => {
    if (!selected) return;
    save(zones.filter((zone) => zone.id !== selected.id));
    setSelectedId(null);
  };
  const addPointAt = ([lng, lat]: [number, number]) => {
    if (selected) patch({ polygon: [...selected.polygon, [roundDegrees(lat), roundDegrees(lng)]] });
  };
  const moveHandle = (id: string, [lng, lat]: [number, number]) => {
    const index = Number(id.slice(id.lastIndexOf(":") + 1));
    if (!selected || !id.startsWith(`${selected.id}:`) || !selected.polygon[index]) return;
    patch({ polygon: selected.polygon.map((point, at): [number, number] => (at === index ? [roundDegrees(lat), roundDegrees(lng)] : point)) });
  };
  const onSelect = (selection: MapSelection) => {
    // Drawing: a click inside a drawn zone still adds a point to the selected one.
    if (drawing && selected) return addPointAt(selection.position);
    if (selection.kind === "zones" && typeof selection.properties.id === "string") setSelectedId(selection.properties.id);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {base ? (
          <MapCanvas
            base={base}
            data={data}
            handles={handles}
            label={t("title")}
            className="h-80 w-full rounded-lg"
            onSelect={onSelect}
            onMapClick={(position) => {
              if (drawing && selected) addPointAt(position);
            }}
            onHandleDrag={moveHandle}
          />
        ) : (
          <div aria-busy="true" className="bg-muted h-80 w-full animate-pulse rounded-lg" />
        )}

        <div className="flex flex-wrap items-center gap-2">
          {zones.map((zone) => (
            <Button
              key={zone.id}
              type="button"
              size="sm"
              variant={zone.id === selectedId ? "default" : "outline"}
              aria-pressed={zone.id === selectedId}
              onClick={() => setSelectedId(zone.id)}
            >
              <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: zone.color }} />
              {zone.name}
            </Button>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={addZone}>
            <Plus /> {t("add")}
          </Button>
        </div>

        {zones.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("empty")}</p>
        ) : null}

        {selected ? (
          <div className="space-y-4 rounded-lg border p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="zone-name">{t("name")}</Label>
                <Input id="zone-name" value={selected.name} maxLength={100} onChange={(event) => patch({ name: event.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="zone-branch">{t("branch")}</Label>
                <NativeSelect
                  id="zone-branch"
                  className="w-full"
                  value={selected.branchId ?? ""}
                  onChange={(event) => patch({ branchId: event.target.value || null })}
                >
                  <option value="">{t("nearest")}</option>
                  {branches.map((branch) => (
                    <option key={branch._id} value={branch._id}>
                      {branch.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="zone-priority">{t("priority")}</Label>
                <NumberInput
                  id="zone-priority"
                  min={-1000}
                  max={1000}
                  step={1}
                  className="w-28"
                  value={selected.priority ?? 0}
                  whenEmpty="keep"
                  normalize={Math.trunc}
                  onValueChange={(value) => {
                    if (value !== undefined) patch({ priority: value });
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="zone-color">{t("colour")}</Label>
                <Input
                  id="zone-color"
                  type="color"
                  className="h-9 w-16 p-1"
                  value={/^#[0-9a-fA-F]{6}$/.test(selected.color) ? selected.color : ZONE_COLORS[0]}
                  onChange={(event) => patch({ color: event.target.value })}
                />
              </div>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t("points")}</legend>
              <Button type="button" size="sm" variant={drawing ? "default" : "outline"} aria-pressed={drawing} onClick={() => setDrawing(!drawing)}>
                {t("draw")}
              </Button>
              <p className="text-muted-foreground text-xs">
                {drawing ? t("hintDraw") : t("hintDrag")}
              </p>
              {selected.polygon.length < 3 ? (
                <p className="text-muted-foreground text-sm">{t("needThree")}</p>
              ) : null}
              {selected.polygon.map(([lat, lng], index) => (
                <div key={index} className="flex items-center gap-2">
                  <span className="text-muted-foreground w-6 text-sm tabular-nums">{index + 1}</span>
                  <NumberInput
                    aria-label={t("pointLat", { n: index + 1 })}
                    min={-90}
                    max={90}
                    step={0.0001}
                    className="w-32"
                    value={lat}
                    whenEmpty="keep"
                    onValueChange={(value) => setPoint(index, 0, value)}
                  />
                  <NumberInput
                    aria-label={t("pointLng", { n: index + 1 })}
                    min={-180}
                    max={180}
                    step={0.0001}
                    className="w-32"
                    value={lng}
                    whenEmpty="keep"
                    onValueChange={(value) => setPoint(index, 1, value)}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={t("pointRemove", { n: index + 1 })}
                    onClick={() => patch({ polygon: selected.polygon.filter((_, at) => at !== index) })}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
              <Button type="button" size="sm" variant="outline" onClick={addPoint}>
                <Plus /> {t("addPoint")}
              </Button>
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-3">
              {(
                [
                  ["states", t("states"), t("commaHint")],
                  ["cities", t("cities"), t("commaHint")],
                  ["postcodes", t("postcodes"), t("postcodeHint")],
                ] as const
              ).map(([key, label, hint]) => (
                <div key={`${selected.id}-${key}`} className="space-y-1.5">
                  <Label htmlFor={`zone-${key}`}>{label}</Label>
                  <Input
                    id={`zone-${key}`}
                    defaultValue={(selected[key] ?? []).join(", ")}
                    placeholder={hint}
                    onBlur={(event) => patch({ [key]: parseRules(event.target.value) })}
                  />
                </div>
              ))}
            </div>
            <p className="text-muted-foreground text-xs">
              {t("rulesNote")}
            </p>

            <Button type="button" size="sm" variant="destructive" onClick={removeZone}>
              <Trash2 /> {t("delete")}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
