"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useLocale } from "next-intl";
import { Bike, Loader2, Plus } from "lucide-react";
import { useRouter } from "@/hooks/use-locale-navigation";
import { useListNavigation } from "@/hooks/use-list-navigation";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CurrencyCell,
  DataTable,
  type DataTableColumn,
  type DataTableFilter,
  type DataTableTab,
} from "@/components/ui/data-table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { toast } from "@/components/ui/toast-notification";
import { apiClient, describeApiError } from "@/lib/api/client";
import type { RiderListRow } from "@/lib/delivery/rider-list";
import { ListTime, PersonCell, RiderStatusBadge } from "./delivery-cells";

export const VEHICLE_LABEL: Record<string, string> = {
  bicycle: "Bicycle",
  motorbike: "Motorbike",
  car: "Car",
  van: "Van",
  on_foot: "On foot",
};

const TABS: DataTableTab[] = [
  { id: "all", label: "All" },
  { id: "on_duty", label: "On duty" },
  { id: "off_duty", label: "Off duty" },
  { id: "switched_off", label: "Switched off" },
];

const VEHICLE_FILTER: DataTableFilter[] = [
  {
    id: "vehicle",
    label: "Vehicle",
    type: "select",
    options: [
      { label: "All vehicles", value: "all" },
      ...Object.entries(VEHICLE_LABEL).map(([value, label]) => ({ label, value })),
    ],
  },
];

/**
 * The store's riders (/admin/riders), and adding one. The page fetches the
 * rows on the server from the query string (riders-list-view.tsx); every
 * control here is a navigation. A rider added here gets an invite email to
 * set their own password, the same way a team member does (POST
 * /api/admin/riders), then signs in to the Rider app.
 */
export function RidersList({
  data,
  pagination,
  canAdd,
  mayViewPay,
}: {
  data: RiderListRow[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  /** Assign riders: the right that adds one. */
  canAdd: boolean;
  /** View or pay riders: shows what each has earned. */
  mayViewPay: boolean;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const list = useListNavigation<RiderListRow>({ items: data, pagination, filterIds: ["vehicle"] });

  const header = buildAdminCommerceTableHeader({
    title: "Riders",
    addAction: canAdd
      ? {
          id: "add",
          label: "Add rider",
          icon: <Plus className="h-4 w-4" />,
          variant: "default",
          onClick: () => setAdding(true),
        }
      : undefined,
  });

  const columns = useMemo<DataTableColumn<RiderListRow>[]>(
    () => [
      {
        id: "rider",
        header: "Rider",
        cell: (rider) => (
          <PersonCell name={rider.name} email={rider.email} image={rider.image} href={`/admin/riders/${rider.userId}`} />
        ),
        className: "w-[260px]",
      },
      {
        id: "vehicle",
        header: "Vehicle",
        cell: (rider) =>
          rider.vehicleType ? (
            <div>
              <div>{VEHICLE_LABEL[rider.vehicleType] ?? rider.vehicleType}</div>
              {rider.numberPlate ? <div className="text-xs text-muted-foreground">{rider.numberPlate}</div> : null}
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "status",
        header: "Status",
        cell: (rider) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <RiderStatusBadge isActive={rider.isActive} onDuty={rider.onDuty} />
            {rider.documentsPaused ? <Badge variant="destructive">Documents expired</Badge> : null}
          </div>
        ),
      },
      {
        id: "openJobs",
        header: "Open jobs",
        cell: (rider) => rider.openJobs.toLocaleString(),
        className: "text-right tabular-nums",
      },
      {
        id: "deliveredToday",
        header: "Delivered today",
        cell: (rider) => rider.deliveredToday.toLocaleString(),
        className: "text-right tabular-nums",
      },
      {
        id: "cashHeld",
        header: "Cash held",
        cell: (rider) => <CurrencyCell value={rider.cashHeld} />,
        className: "text-right tabular-nums",
      },
      {
        id: "earnings",
        header: "Earned",
        hidden: !mayViewPay,
        cell: (rider) => <CurrencyCell value={rider.earnings ?? 0} />,
        className: "text-right tabular-nums",
      },
      {
        id: "lastDelivery",
        header: "Last delivery",
        cell: (rider) => (
          <span className="text-sm text-muted-foreground">
            <ListTime iso={rider.lastDeliveredAt} />
          </span>
        ),
      },
    ],
    [mayViewPay],
  );

  return (
    <>
      <DataTable
        data={list.items}
        columns={columns}
        keyField="userId"
        isLoading={list.isLoading}
        loadingMode="rows"
        title={header.title}
        actions={header.actions}
        tabs={TABS}
        activeTab={list.activeTab}
        onTabChange={list.handleTabChange}
        searchable
        searchPlaceholder="Search by name, email, phone or number plate"
        searchValue={list.search}
        onSearchChange={list.handleSearchChange}
        filters={VEHICLE_FILTER}
        filterValues={list.filters}
        onFilterChange={list.handleFilterChange}
        toolbarActions={header.toolbarActions}
        toolbarLayout={header.toolbarLayout}
        tabsVariant={header.tabsVariant}
        filtersVariant={header.filtersVariant}
        appearance={header.appearance}
        stackedTopControls={header.stackedTopControls}
        showToolbarSortButton={header.showToolbarSortButton}
        sortColumn={list.sortBy}
        sortDirection={list.sortOrder}
        onSortChange={list.handleSortChange}
        pagination={list.pagination}
        onPageChange={list.handlePageChange}
        onPageSizeChange={list.handlePageSizeChange}
        onRowClick={(rider) => router.push(`/admin/riders/${rider.userId}`)}
        emptyMessage="No riders here."
        emptyDescription="Each rider signs in to the Rider app, goes on duty, and delivers the jobs the dispatch board gives them."
        emptyIcon={<Bike className="h-8 w-8" />}
      />

      {canAdd ? (
        <AddRiderDialog
          open={adding}
          onOpenChange={setAdding}
          onAdded={() => {
            setAdding(false);
            list.refetch();
          }}
        />
      ) : null}
    </>
  );
}

function AddRiderDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; onAdded: () => void }) {
  const locale = useLocale();
  const [form, setForm] = useState({ name: "", email: "", phone: "", vehicleType: "", numberPlate: "" });
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await apiClient.post("/api/admin/riders", form, { query: { locale } });
      toast.success(`Invite sent to ${form.email}.`);
      setForm({ name: "", email: "", phone: "", vehicleType: "", numberPlate: "" });
      props.onAdded();
    } catch (error) {
      toast.error(describeApiError(error, "The rider could not be added."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Add rider</DialogTitle>
            <DialogDescription>
              They get an email to set a password, then sign in to the Rider app. Email must be set up in Settings →
              Email.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="rider-name">Name</Label>
            <Input id="rider-name" required value={form.name} onChange={(e) => set("name")(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rider-email">Email</Label>
            <Input
              id="rider-email"
              type="email"
              required
              value={form.email}
              onChange={(e) => set("email")(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rider-phone">Phone</Label>
            <Input id="rider-phone" type="tel" value={form.phone} onChange={(e) => set("phone")(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="rider-vehicle">Vehicle</Label>
              <NativeSelect
                id="rider-vehicle"
                className="w-full"
                value={form.vehicleType}
                onChange={(e) => set("vehicleType")(e.target.value)}
              >
                <option value="">—</option>
                {Object.entries(VEHICLE_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rider-plate">Number plate</Label>
              <Input id="rider-plate" value={form.numberPlate} onChange={(e) => set("numberPlate")(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              Send invite
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
