"use client";

import { useEffect, useState, type ReactNode } from "react";
import { JOB_STATUS_COLORS, JOB_STATUS_FALLBACK_COLOR, RIDER_LIVE_COLOR, RIDER_STALE_COLOR } from "@/components/maps/map-types";
import { cn } from "@/lib/utils";
import { formatCurrency } from "@/lib/intl/money";
import { agoLabel, jobTitle, jobsForList, ridersForList, statusLabel, type MapCounts, type MapJob, type MapRider, type SelectionParams } from "./map-model";

/** When the map was last brought up to date, counting the seconds since. */
export function UpdatedAgo({ at }: { at: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return at === null ? null : <span className="text-muted-foreground text-xs">Updated {agoLabel(at, now)}</span>;
}

const ROW = "hover:bg-muted flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-start text-sm";

function Dot({ color }: { color: string }) {
  return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />;
}

function Stat({ color, count, label }: { color?: string; count: number; label: string }) {
  return (
    <li className="bg-muted/50 flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs">
      {color ? <Dot color={color} /> : null}
      <span className="font-semibold tabular-nums">{count}</span>
      {label}
    </li>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-1">
      <h3 className="bg-background sticky top-0 z-10 py-1 text-sm font-medium">
        {title}
        {count === undefined ? null : <span className="text-muted-foreground ms-1.5 font-normal">{count}</span>}
      </h3>
      {children}
    </section>
  );
}

/**
 * The full screen map's side panel: what the monitor counts, the selected
 * rider's or job's card, and the riders and open jobs on show as lists. A click
 * on a row selects it the way a click on the map does.
 */
export function MapPanel({
  counts,
  riders,
  jobs,
  selection,
  asOf,
  locale,
  notices,
  selected,
  onPickRider,
  onPickJob,
}: {
  counts: MapCounts;
  riders: MapRider[];
  jobs: MapJob[];
  selection: SelectionParams;
  /** When the riders' ages are counted to: the time of the last update. */
  asOf: number;
  locale: string;
  notices?: ReactNode;
  selected?: ReactNode;
  onPickRider: (rider: MapRider) => void;
  onPickJob: (job: MapJob) => void;
}) {
  return (
    <div className="space-y-4 pt-3">
      {notices}
      <section aria-label="Counts" className="space-y-2">
        <ul className="flex flex-wrap gap-1.5" aria-label="Riders">
          <Stat color={RIDER_LIVE_COLOR} count={counts.ridersLive} label="Live" />
          <Stat color={RIDER_STALE_COLOR} count={counts.ridersQuiet} label="Quiet" />
          {counts.ridersNoPosition > 0 ? <Stat count={counts.ridersNoPosition} label="No position" /> : null}
        </ul>
        <ul className="flex flex-wrap gap-1.5" aria-label="Open jobs">
          {counts.jobs.map(({ status, count }) => (
            <Stat key={status} color={JOB_STATUS_COLORS[status] ?? JOB_STATUS_FALLBACK_COLOR} count={count} label={statusLabel(status)} />
          ))}
          {counts.jobsNoPoint > 0 ? <Stat count={counts.jobsNoPoint} label="No point on the map" /> : null}
          {counts.jobs.length === 0 ? <li className="text-muted-foreground text-xs">No open jobs.</li> : null}
        </ul>
      </section>

      {selected}

      <Section title="Riders" count={riders.length}>
        {riders.length ? (
          <ul>
            {ridersForList(riders).map((rider) => {
              const active = !selection.job && selection.rider === rider.id;
              return (
                <li key={rider.id}>
                  <button type="button" aria-pressed={active} className={cn(ROW, active && "bg-muted")} onClick={() => onPickRider(rider)}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{rider.name}</span>
                      <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                        <Dot color={rider.position?.live ? RIDER_LIVE_COLOR : RIDER_STALE_COLOR} />
                        {rider.position ? (rider.position.live ? "Live" : `Quiet, ${agoLabel(rider.position.at, asOf)}`) : "No position"}
                      </span>
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {rider.openJobs} open {rider.openJobs === 1 ? "job" : "jobs"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground px-2 text-sm">No riders on duty match.</p>
        )}
      </Section>

      <Section title="Open jobs" count={jobs.length}>
        {jobs.length ? (
          <ul>
            {jobsForList(jobs).map((job) => {
              const active = selection.job === job.id;
              return (
                <li key={job.id}>
                  <button type="button" aria-pressed={active} className={cn(ROW, active && "bg-muted")} onClick={() => onPickJob(job)}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{jobTitle(job)}</span>
                      <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                        <Dot color={JOB_STATUS_COLORS[job.status] ?? JOB_STATUS_FALLBACK_COLOR} />
                        {statusLabel(job.status)}
                      </span>
                    </span>
                    {job.amountDue > 0 ? (
                      <span className="shrink-0 text-xs">{formatCurrency(job.amountDue, job.currency ?? "USD", locale)} to collect</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-muted-foreground px-2 text-sm">No open jobs match.</p>
        )}
      </Section>
    </div>
  );
}
