"use client";

import type { ReactNode } from "react";
import { useLocale } from "next-intl";
import Link from "@/components/language/link";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { formatShortTime } from "@/lib/activity-log/time";
import { cn } from "@/lib/utils";

/**
 * Cells the Delivery list pages share (dispatch, riders, rider applications,
 * rider payouts, a rider's own tabs), so one person, one moment, one order,
 * one job or one rider's duty reads the same on each of them.
 */

/** A delivery job's status in the words a dispatcher uses. */
export const JOB_STATUS_LABEL: Record<string, string> = {
  unassigned: "Unassigned",
  assigned: "Assigned",
  picked_up: "On the way",
  failed_attempt: "Failed attempt",
  delivered: "Delivered",
  returned: "Returned",
  cancelled: "Cancelled",
};

const JOB_STATUS_TONE: Record<string, string> = {
  unassigned: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
  assigned: "bg-sky-100 text-sky-900 dark:bg-sky-500/15 dark:text-sky-300",
  picked_up: "bg-indigo-100 text-indigo-900 dark:bg-indigo-500/15 dark:text-indigo-300",
  failed_attempt: "bg-red-100 text-red-900 dark:bg-red-500/15 dark:text-red-300",
  delivered: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-300",
  returned: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

/** A delivery job's status badge, toned by how far along the job is. */
export function JobStatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={cn("border-transparent", JOB_STATUS_TONE[status])}>
      {JOB_STATUS_LABEL[status] ?? status}
    </Badge>
  );
}

/** The order a row belongs to, as a link, with when the row began under it and anything else after. */
export function OrderCell({
  orderId,
  orderNumber,
  at,
  children,
}: {
  orderId: string;
  orderNumber?: string;
  at?: string;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <Link href={`/admin/orders/${orderId}`} className="font-medium hover:text-blue-600 hover:underline">
        #{orderNumber ?? orderId.slice(-6)}
      </Link>
      {at ? (
        <div className="text-xs text-muted-foreground">
          <ListTime iso={at} />
        </div>
      ) : null}
      {children}
    </div>
  );
}

function initialsOf(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

/**
 * When a row happened, to the minute, in the viewer's locale and time zone.
 * The server can sit in another time zone than the browser, so its render of
 * the time may not be the browser's: `suppressHydrationWarning`, as the orders
 * table does for the same reason.
 */
export function ListTime({ iso }: { iso?: string | null }) {
  const locale = useLocale();
  if (!iso) return <span className="text-muted-foreground">—</span>;
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {formatShortTime(iso, locale)}
    </time>
  );
}

/** A person: their picture or initials, their name, and their email under it. */
export function PersonCell({
  name,
  email,
  image,
  href,
}: {
  name: string;
  email?: string;
  image?: string;
  href?: string;
}) {
  const identity = (
    <div className="flex items-center gap-3">
      <Avatar className="size-9">
        <AvatarImage src={image} alt={name} />
        <AvatarFallback>{initialsOf(name)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 max-w-55">
        <p className={cn("truncate font-medium", href && "hover:text-blue-600 hover:underline")}>{name}</p>
        {email ? <p className="truncate text-xs text-muted-foreground">{email}</p> : null}
      </div>
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {identity}
    </Link>
  ) : (
    identity
  );
}

/** A rider's duty: switched off by the store, on duty, or off duty. */
export function RiderStatusBadge({ isActive, onDuty }: { isActive: boolean; onDuty: boolean }) {
  const status = !isActive
    ? { label: "Switched off", variant: "outline" as const, dot: "bg-muted-foreground" }
    : onDuty
      ? { label: "On duty", variant: "default" as const, dot: "bg-emerald-500" }
      : { label: "Off duty", variant: "secondary" as const, dot: "bg-muted-foreground" };
  return (
    <Badge variant={status.variant} className="gap-1.5">
      <span className={cn("h-1.5 w-1.5 rounded-full", status.dot)} />
      {status.label}
    </Badge>
  );
}
