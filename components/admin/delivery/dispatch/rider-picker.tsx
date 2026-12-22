"use client";

import { useEffect, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiClient } from "@/lib/api/client";

export interface PickedRider {
  userId: string;
  name: string;
  onDuty: boolean;
}

interface RiderRow {
  userId: string;
  onDuty: boolean;
  isActive: boolean;
  user?: { name?: string; email?: string };
}

const toPicked = (row: RiderRow): PickedRider => ({
  userId: String(row.userId),
  name: row.user?.name || row.user?.email || "Rider",
  onDuty: row.onDuty,
});

/**
 * A rider search: types a name or email, asks `GET /api/admin/riders?q=`
 * (twenty at a time), and hands back the one picked. For a fleet too large for
 * a plain list.
 */
export function RiderPicker(props: {
  value: PickedRider | null;
  onChange: (rider: PickedRider | null) => void;
  placeholder?: string;
  disabled?: boolean;
  activeOnly?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<PickedRider[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    const timer = setTimeout(() => {
      setLoading(true);
      apiClient
        .get<{ items: RiderRow[] }>("/api/admin/riders", { query: { q, limit: 20 } })
        .then((answer) => {
          if (!stale) setRows((answer?.items ?? []).filter((row) => !props.activeOnly || row.isActive).map(toPicked));
        })
        .catch(() => {
          if (!stale) setRows([]);
        })
        .finally(() => {
          if (!stale) setLoading(false);
        });
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open, q, props.activeOnly]);

  return (
    <div className="flex items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" size="sm" disabled={props.disabled} className={props.className}>
            <Search className="size-4" />
            <span className="truncate">{props.value?.name ?? props.placeholder ?? "Find a rider"}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 space-y-2 p-2">
          <Input
            autoFocus
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Name or email"
            aria-label="Search riders"
          />
          {loading ? (
            <div className="text-muted-foreground flex items-center gap-2 p-2 text-sm">
              <Loader2 className="size-4 animate-spin" />
              Searching…
            </div>
          ) : rows.length === 0 ? (
            <p className="text-muted-foreground p-2 text-sm">No rider found.</p>
          ) : (
            <ul className="max-h-60 overflow-y-auto">
              {rows.map((rider) => (
                <li key={rider.userId}>
                  <button
                    type="button"
                    className="hover:bg-accent min-h-9 w-full rounded px-2 text-start text-sm"
                    onClick={() => {
                      props.onChange(rider);
                      setOpen(false);
                    }}
                  >
                    {rider.name}
                    {rider.onDuty ? "" : " (off duty)"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </PopoverContent>
      </Popover>
      {props.value ? (
        <Button type="button" variant="ghost" size="icon" aria-label="Clear rider" onClick={() => props.onChange(null)}>
          <X className="size-4" />
        </Button>
      ) : null}
    </div>
  );
}
