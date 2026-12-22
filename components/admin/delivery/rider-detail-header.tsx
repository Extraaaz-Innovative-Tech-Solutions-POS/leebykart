"use client";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { RiderStatusBadge } from "./delivery-cells";

export interface RiderHeaderData {
  name?: string;
  email?: string;
  image?: string;
  isActive: boolean;
  onDuty: boolean;
  /** A document needed for work has expired: no duty, no new jobs. */
  documentsPaused: boolean;
  earned: string;
  cashHeld: string;
  /** Earned less cash held, printed with the sign. Left out while it is not known. */
  balance?: string;
  /** The balance is under the store's floor: no new offers until a top-up. */
  jobsPaused?: boolean;
  /** Null while the jobs are not known (still loading, or not the viewer's to see). */
  openJobs: number | null;
  lastDeliveredAt?: string;
}

function getInitials(name?: string) {
  if (!name) return "RI";
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function formatRelative(date?: string) {
  if (!date) return "—";
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return "—";
  const days = Math.floor((Date.now() - parsed.getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 365) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} years ago`;
}

function KpiCell({ label, value, loading }: { label: string; value: string; loading?: boolean }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {loading ? (
        <Skeleton className="mt-1.5 h-6 w-20" />
      ) : (
        <p className="mt-0.5 truncate text-lg font-semibold tabular-nums">{value}</p>
      )}
    </div>
  );
}

/**
 * Who the rider is and how they stand, above their tabs: the same card as a
 * customer's (customer-detail-header.tsx), with a rider's figures — what they
 * earned, the cash they hold for the store, their balance (earned less cash
 * held), their open jobs and their last delivery.
 */
export function RiderDetailHeader({ data, loading = false }: { data: RiderHeaderData; loading?: boolean }) {
  return (
    <div className="rounded-xl border bg-card">
      <div className="flex items-center gap-4 p-4 sm:p-5">
        {loading ? (
          <Skeleton className="h-14 w-14 shrink-0 rounded-full" />
        ) : (
          <Avatar className="h-14 w-14">
            <AvatarImage src={data.image} alt={data.name || "Rider"} />
            <AvatarFallback>{getInitials(data.name)}</AvatarFallback>
          </Avatar>
        )}
        <div className="min-w-0">
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-6 w-44" />
              <Skeleton className="h-4 w-56" />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-xl font-semibold">{data.name || data.email || "Rider"}</h2>
                <RiderStatusBadge isActive={data.isActive} onDuty={data.onDuty} />
                {data.documentsPaused ? <Badge variant="destructive">Documents expired</Badge> : null}
                {data.jobsPaused ? <Badge variant="destructive">Below the balance floor</Badge> : null}
              </div>
              {data.email ? <p className="mt-0.5 truncate text-sm text-muted-foreground">{data.email}</p> : null}
            </>
          )}
        </div>
      </div>

      <div
        className={cn(
          "grid grid-cols-2 divide-x divide-y border-t lg:divide-y-0",
          data.balance === undefined ? "lg:grid-cols-4" : "lg:grid-cols-5",
        )}
      >
        <KpiCell label="Earned" value={data.earned} loading={loading} />
        <KpiCell label="Cash held" value={data.cashHeld} loading={loading} />
        {data.balance !== undefined ? <KpiCell label="Balance" value={data.balance} loading={loading} /> : null}
        <KpiCell
          label="Open jobs"
          value={data.openJobs === null ? "—" : data.openJobs.toLocaleString()}
          loading={loading}
        />
        <KpiCell label="Last delivery" value={formatRelative(data.lastDeliveredAt)} loading={loading} />
      </div>
    </div>
  );
}
