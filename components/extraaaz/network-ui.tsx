"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { apiClient, describeApiError } from "@/lib/api/client";
import { toast } from "@/components/ui/toast-notification";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

let activeOrganisation: string | null = null;

/** The organisation a member of several acts as; sent on every network call. */
export function setActiveOrganisation(id: string | null) {
  activeOrganisation = id;
}

function headers(): Record<string, string> | undefined {
  return activeOrganisation ? { "x-network-organisation": activeOrganisation } : undefined;
}

export const netApi = {
  get: <T,>(path: string, query?: Record<string, string | undefined>) =>
    apiClient.get<T>(`/api/extraaaz${path}`, {
      headers: headers(),
      query: query
        ? (Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== "")) as Record<string, string>)
        : undefined,
    }),
  post: async <T,>(path: string, body: unknown, success?: string): Promise<T | null> => {
    try {
      const result = await apiClient.request<T>("POST", `/api/extraaaz${path}`, body, { headers: headers() });
      toast.success(success ?? result.message ?? "Saved");
      return result.data;
    } catch (error) {
      toast.error(describeApiError(error, "Something went wrong"));
      return null;
    }
  },
};

/** Load a network resource and reload it on demand. */
export function useNetworkData<T>(path: string | null, query?: Record<string, string | undefined>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const key = JSON.stringify(query ?? {});
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await netApi.get<T>(path, JSON.parse(key)));
      setError(null);
    } catch (err) {
      setError(describeApiError(err, "Could not load"));
    } finally {
      setLoading(false);
    }
  }, [path, key]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload };
}

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">{title}</CardTitle>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export interface Column<T> {
  label: string;
  render: (row: T) => ReactNode;
  className?: string;
}

export function DataTable<T>({
  rows,
  columns,
  empty = "Nothing here yet",
  rowKey,
}: {
  rows: readonly T[] | null | undefined;
  columns: Column<T>[];
  empty?: string;
  rowKey: (row: T, index: number) => string;
}) {
  if (!rows) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((c) => (
              <TableHead key={c.label} className={c.className}>
                {c.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={rowKey(row, i)}>
              {columns.map((c) => (
                <TableCell key={c.label} className={c.className}>
                  {c.render(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

const STATUS_TONE: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  active: "default",
  approved: "default",
  paid: "default",
  delivered: "default",
  healthy: "default",
  pending_kyc: "secondary",
  pending: "secondary",
  requested: "secondary",
  suspended: "destructive",
  rejected: "destructive",
  failed: "destructive",
  rto: "destructive",
  error: "destructive",
};

export function StatusBadge({ status }: { status?: string | null }) {
  if (!status) return <span className="text-muted-foreground">—</span>;
  return <Badge variant={STATUS_TONE[status] ?? "outline"}>{status.replace(/_/g, " ")}</Badge>;
}

/** Paise as rupees, the only way money is shown in the network screens. */
export function rupees(paise: number | null | undefined) {
  const value = (paise ?? 0) / 100;
  return value.toLocaleString("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });
}

export function shortDate(value: string | Date | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

export function NativeSelect({
  value,
  onChange,
  options,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  className?: string;
}) {
  return (
    <select
      className={`h-9 rounded-md border border-input bg-background px-3 text-sm ${className ?? ""}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
