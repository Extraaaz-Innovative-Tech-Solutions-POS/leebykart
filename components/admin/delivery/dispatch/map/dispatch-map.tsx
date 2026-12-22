"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useLocale } from "next-intl";
import { useSearchParams } from "next/navigation";
import { Loader2, Maximize2, Phone, X } from "lucide-react";
import { MapCanvas, type MapBase, type MapBounds, type MapFocus, type MapSelection } from "@/components/maps/map-canvas";
import { JOB_STATUS_COLORS, JOB_STATUS_FALLBACK_COLOR, RIDER_LIVE_COLOR, RIDER_STALE_COLOR } from "@/components/maps/map-types";
import Link from "@/components/language/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { toast } from "@/components/ui/toast-notification";
import { WarningBanner } from "@/components/ui/warning-banner";
import { apiClient } from "@/lib/api/client";
import { useLiveResource } from "@/hooks/use-live-resource";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/intl/money";
import { DEFAULT_TILE_URL } from "@/lib/maps/defaults";
import { MapFullScreen } from "./map-full-screen";
import {
  agoLabel,
  countsOf,
  filterJobs,
  filterRiders,
  jobTitle,
  LARGE_FLEET,
  mapUrlFor,
  NO_FILTERS,
  nearbyRiders,
  readSelection,
  replaceSelection,
  statusesOf,
  statusLabel,
  toMapData,
  type MapFilters,
  type MapJob,
  type MapRider,
  type MapSnapshot,
} from "./map-model";
import { MapPanel } from "./map-panel";
import { OFFER_ROUTE_READY, offerRefusal, offerUrl } from "./offer";

/** How often the map asks again; the hook holds the ticks while the tab is hidden and answers 304s from its ETag. */
export const MAP_POLL_MS = 10_000;
export const MAP_URL = "/api/admin/dispatch/map";
/** The map's box: across the card and short, so the board under it starts high on the page. */
const MAP_FRAME = "h-64 w-full overflow-hidden rounded-lg";
/** The least zoom a rider or job picked from a list is shown at: past it, points no longer group into counts. */
const FOCUS_ZOOM = 15;

function baseOf(maps: MapSnapshot["maps"]): MapBase {
  return maps.styleUrl
    ? { styleUrl: maps.styleUrl, ...(maps.styleUrlDark ? { styleUrlDark: maps.styleUrlDark } : {}) }
    : { rasterTileUrl: maps.tileUrl ?? DEFAULT_TILE_URL, ...(maps.attribution ? { attribution: maps.attribution } : {}) };
}

/**
 * The element the map is drawn into. React does not place it: the card and the
 * full screen each hold it while they show, so the map keeps its view and is
 * never made twice.
 */
function makeStage(): HTMLDivElement | null {
  if (typeof document === "undefined") return null;
  const stage = document.createElement("div");
  stage.className = "size-full";
  return stage;
}

/** Holds the map's element while the layout this is in shows the map; the element fills it. */
function MapSlot({ stage, className }: { stage: HTMLDivElement | null; className: string }) {
  const hold = useCallback(
    (slot: HTMLDivElement | null) => {
      if (slot && stage) slot.appendChild(stage);
    },
    [stage],
  );
  return <div ref={hold} className={className} />;
}

const chooseJob = (id: string) => replaceSelection({ job: id, rider: null });

export function DispatchMap() {
  const locale = useLocale();
  const searchParams = useSearchParams();
  const selection = readSelection(searchParams);
  const [filters, setFilters] = useState<MapFilters>(NO_FILTERS);
  const [fullScreen, setFullScreen] = useState(false);
  const [focus, setFocus] = useState<MapFocus>();
  const [stage] = useState(makeStage);

  // A large fleet is loaded by view: once an answer is that big, every request carries the box on screen.
  const view = useRef<MapBounds | null>(null);
  const large = useRef(false);
  const { data, error, isLoading, updatedAt, refresh } = useLiveResource<MapSnapshot>(() => mapUrlFor(MAP_URL, view.current, large.current ? LARGE_FLEET : 0), {
    intervalMs: MAP_POLL_MS,
    pushIntervalMs: MAP_POLL_MS,
    onData: (snapshot) => {
      if (snapshot.jobs.length + snapshot.riders.length >= LARGE_FLEET) large.current = true;
    },
  });
  const onViewChange = useCallback(
    (bounds: MapBounds) => {
      view.current = bounds;
      if (large.current) void refresh();
    },
    [refresh],
  );


  const mapData = useMemo(() => (data ? toMapData(data, filters) : undefined), [data, filters]);
  const base = useMemo(() => (data ? baseOf(data.maps) : null), [data]);
  // With a job open, a rider picked on the map or in a list is the one chosen for it.
  const chooseRider = useCallback((id: string) => replaceSelection(selection.job ? { rider: id } : { rider: id, job: null }), [selection.job]);
  const onSelect = useCallback(
    (hit: MapSelection) => {
      const id = String(hit.properties.id ?? "");
      if (!id) return;
      if (hit.kind === "riders") chooseRider(id);
      else if (hit.kind === "jobs") chooseJob(id);
    },
    [chooseRider],
  );
  // What the lists and counts show is what the map shows: the filtered riders and jobs.
  const shown = useMemo(
    () => (data ? { riders: filterRiders(data.riders, filters), jobs: filterJobs(data.jobs, filters) } : null),
    [data, filters],
  );

  if (isLoading) {
    return (
      <>
        <MapHeader />
        <div role="status" aria-busy="true" aria-label="Loading map" className={cn("bg-muted animate-pulse", MAP_FRAME)} />
      </>
    );
  }
  if (!data || updatedAt === null || !base || !mapData || !shown) {
    return (
      <>
        <MapHeader />
        <WarningBanner>{error?.message ?? "The map could not be loaded."}</WarningBanner>
      </>
    );
  }

  const statuses = statusesOf(data.jobs);
  const rider = !selection.job && selection.rider ? data.riders.find((item) => item.id === selection.rider) : undefined;
  const job = selection.job ? data.jobs.find((item) => item.id === selection.job) : undefined;
  const clear = () => replaceSelection({ job: null, rider: null });
  const setFilter = (patch: Partial<MapFilters>) => setFilters((current) => ({ ...current, ...patch }));

  const legend = (
    <ul className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="Legend">
      <LegendItem color={RIDER_LIVE_COLOR} label="Rider, live" />
      <LegendItem color={RIDER_STALE_COLOR} label="Rider, quiet" />
      {statuses.map((status) => (
        <LegendItem key={status} color={JOB_STATUS_COLORS[status] ?? JOB_STATUS_FALLBACK_COLOR} label={statusLabel(status)} />
      ))}
    </ul>
  );
  const filterControls = (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Map filters">
      <label className="me-2 flex min-h-8 items-center gap-2 text-sm">
        <input type="checkbox" checked={filters.liveOnly} onChange={(event) => setFilter({ liveOnly: event.target.checked })} />
        Riders live only
      </label>
      <NativeSelect size="sm" aria-label="Branch" value={filters.branchId} onChange={(event) => setFilter({ branchId: event.target.value })}>
        <option value="">All branches</option>
        {data.branches.map((branch) => (
          <option key={branch.id} value={branch.id}>
            {branch.name}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect size="sm" aria-label="Job status" value={filters.status} onChange={(event) => setFilter({ status: event.target.value })}>
        <option value="">All job statuses</option>
        {statuses.map((status) => (
          <option key={status} value={status}>
            {statusLabel(status)}
          </option>
        ))}
      </NativeSelect>
      <NativeSelect size="sm" aria-label="Zone" value={filters.zoneId} onChange={(event) => setFilter({ zoneId: event.target.value })}>
        <option value="">All zones</option>
        {data.zones.map((zone) => (
          <option key={zone.id} value={zone.id}>
            {zone.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
  const notices = (
    <>
      {error ? <WarningBanner>Showing the last map; the latest update failed.</WarningBanner> : null}
      {data.tracking === "off" ? (
        <p className="text-muted-foreground text-xs">Rider tracking is off in Settings → Maps, so riders have no position.</p>
      ) : null}
    </>
  );
  const selected = (
    <>
      {rider ? <RiderCard rider={rider} asOf={updatedAt} locale={locale} onClose={clear} /> : null}
      {job ? (
        <JobCard
          job={job}
          riders={data.riders}
          locale={locale}
          chosenId={selection.rider}
          onClose={clear}
          onPick={(id) => replaceSelection({ rider: id })}
        />
      ) : null}
      {(selection.job || selection.rider) && !rider && !job ? (
        <p className="text-muted-foreground text-xs">
          That {selection.job ? "job" : "rider"} is no longer on the map.{" "}
          <button type="button" className="underline" onClick={clear}>
            Clear
          </button>
        </p>
      ) : null}
    </>
  );

  return (
    <DialogPrimitive.Root open={fullScreen} onOpenChange={setFullScreen}>
      <MapHeader
        legend={fullScreen ? undefined : legend}
        filters={fullScreen ? undefined : filterControls}
        action={
          <DialogPrimitive.Trigger asChild>
            <Button type="button" variant="outline" size="icon-sm" aria-label="Full screen" title="Full screen">
              <Maximize2 />
            </Button>
          </DialogPrimitive.Trigger>
        }
      />
      {fullScreen ? (
        <div aria-hidden className={cn("bg-muted", MAP_FRAME)} />
      ) : (
        <>
          {notices}
          <MapSlot stage={stage} className={MAP_FRAME} />
          {data.unlocated > 0 ? <p className="text-muted-foreground text-xs">{data.unlocated} open job(s) have no point on the map yet.</p> : null}
          {selected}
        </>
      )}
      {fullScreen ? (
        <MapFullScreen
          filters={filterControls}
          legend={legend}
          updatedAt={updatedAt}
          map={<MapSlot stage={stage} className="absolute inset-0" />}
          panel={
            <MapPanel
              counts={countsOf(shown.riders, shown.jobs)}
              riders={shown.riders}
              jobs={shown.jobs}
              selection={selection}
              asOf={updatedAt}
              locale={locale}
              notices={notices}
              selected={selected}
              onPickRider={(item) => {
                chooseRider(item.id);
                if (item.position) setFocus({ position: [item.position.lng, item.position.lat], zoom: FOCUS_ZOOM });
              }}
              onPickJob={(item) => {
                chooseJob(item.id);
                if (item.point) setFocus({ position: [item.point.lng, item.point.lat], zoom: FOCUS_ZOOM });
              }}
            />
          }
        />
      ) : null}
      {stage
        ? createPortal(
            <MapCanvas base={base} data={mapData} label="Dispatch map" className="size-full" focus={focus} onSelect={onSelect} onViewChange={onViewChange} />,
            stage,
          )
        : null}
    </DialogPrimitive.Root>
  );
}

/** The card's header row: "Map" with the legend under it, the filters and the full screen button at the other end. */
function MapHeader({ legend, filters, action }: { legend?: ReactNode; filters?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 space-y-2">
        <h2 className="leading-none font-semibold">Map</h2>
        {legend}
      </div>
      <div className="flex items-start gap-2">
        {filters}
        {action}
      </div>
    </div>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <li className="flex items-center gap-1">
      <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ backgroundColor: color }} />
      {label}
    </li>
  );
}

function CardShell({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <section aria-label={title} className="bg-card max-w-md space-y-2 rounded-lg border p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-medium">{title}</h3>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
          <X />
        </Button>
      </div>
      {children}
    </section>
  );
}

function RiderCard({ rider, asOf, locale, onClose }: { rider: MapRider; asOf: number; locale: string; onClose: () => void }) {
  const { data } = useLiveResource<{ wallet: { cashHeld: number; currency: string | null } }>(
    `/api/admin/riders/${rider.id}/wallet`,
    { intervalMs: 30_000 },
  );
  const cash = data?.wallet;
  return (
    <CardShell title={rider.name} onClose={onClose}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={rider.position?.live ? "default" : "secondary"}>
          {rider.position ? (rider.position.live ? "Live" : `Quiet since ${agoLabel(rider.position.at, asOf)}`) : "No position"}
        </Badge>
        {rider.vehicleType ? <span className="text-muted-foreground capitalize">{rider.vehicleType}</span> : null}
      </div>
      <dl className="grid grid-cols-2 gap-1">
        <dt className="text-muted-foreground">Open jobs</dt>
        <dd>{rider.openJobs}</dd>
        <dt className="text-muted-foreground">Cash held</dt>
        <dd>{cash ? formatCurrency(cash.cashHeld, cash.currency ?? "USD", locale) : "…"}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        {rider.phone ? (
          <Button asChild size="sm" variant="outline">
            <a href={`tel:${rider.phone}`}>
              <Phone /> Call
            </a>
          </Button>
        ) : null}
        <Button asChild size="sm" variant="outline">
          <Link href={`/admin/riders/${rider.id}`}>Open rider</Link>
        </Button>
      </div>
    </CardShell>
  );
}

function JobCard({
  job,
  riders,
  locale,
  chosenId,
  onClose,
  onPick,
}: {
  job: MapJob;
  riders: MapRider[];
  locale: string;
  chosenId: string | null;
  onClose: () => void;
  onPick: (riderId: string) => void;
}) {
  const nearby = nearbyRiders(job, riders);
  const [busy, setBusy] = useState(false);
  // The rider picked from the list or the map, else the nearest one.
  const target = riders.find((item) => item.id === chosenId) ?? nearby[0]?.rider;
  const offer = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await apiClient.post(offerUrl(job.id), { riderId: target.id });
      toast.success(`Offered to ${target.name}.`);
    } catch (error) {
      toast.error(offerRefusal(error, "The offer could not be sent."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <CardShell title={jobTitle(job)} onClose={onClose}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{statusLabel(job.status)}</Badge>
        {job.amountDue > 0 ? <span>{formatCurrency(job.amountDue, job.currency ?? "USD", locale)} to collect</span> : null}
      </div>
      {nearby.length ? (
        <ul className="space-y-1" aria-label="Nearby riders">
          {nearby.map(({ rider, km }) => (
            <li key={rider.id} className="flex items-center justify-between gap-2">
              <button
                type="button"
                aria-pressed={rider.id === target?.id}
                className={cn("min-h-8 text-start underline", rider.id === target?.id && "font-semibold")}
                onClick={() => onPick(rider.id)}
              >
                {rider.name}
              </button>
              <span className="text-muted-foreground">{km.toFixed(1)} km</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{job.point ? "No rider with a position is near." : "This job has no point on the map."}</p>
      )}
      <Button type="button" size="sm" disabled={!OFFER_ROUTE_READY || !target || busy || job.status !== "unassigned"} onClick={() => void offer()}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : null}
        {target ? `Offer to ${target.name}` : "Offer to a nearby rider"}
      </Button>
    </CardShell>
  );
}
