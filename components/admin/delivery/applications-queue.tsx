"use client";

import { useState, type FormEvent } from "react";
import { ClipboardList, Loader2, Mail, Send } from "lucide-react";
import { useLocale } from "next-intl";
import Link from "@/components/language/link";
import { useRouter } from "@/hooks/use-locale-navigation";
import { useListNavigation } from "@/hooks/use-list-navigation";
import { buildAdminCommerceTableHeader } from "@/components/admin/admin-commerce-table-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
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
import { toast } from "@/components/ui/toast-notification";
import { apiClient, describeApiError } from "@/lib/api/client";
import type { RiderApplicationListRow, RiderInviteListRow } from "@/lib/delivery/rider-application-list";
import { ListTime, PersonCell } from "./delivery-cells";

/**
 * The rider application queue (/admin/rider-applications, module spec §3, §19):
 * what is waiting for a reviewer or for the applicant to fix, every application
 * by status, and the invitations sent. Reviewing one is the next screen
 * (application-review.tsx). The page fetches the rows on the server from the
 * query string (rider-applications-list-view.tsx); every control here is a
 * navigation. Plain English like the rest of Delivery.
 */

export const APPLICATION_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  in_review: "In review",
  changes_needed: "Changes needed",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

export const APPLICATION_SOURCE_LABEL: Record<string, string> = {
  app: "Rider app",
  website: "Website",
  invite: "Invitation",
};

/** A status badge: what needs a reviewer stands out, what is over is quiet. */
export function ApplicationStatusBadge({ status }: { status: string }) {
  const label = APPLICATION_STATUS_LABEL[status] ?? status;
  if (status === "approved") {
    return <Badge className="border-transparent bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-300">{label}</Badge>;
  }
  if (status === "submitted" || status === "in_review") return <Badge>{label}</Badge>;
  if (status === "changes_needed" || status === "rejected") return <Badge variant="destructive">{label}</Badge>;
  return <Badge variant="secondary">{label}</Badge>;
}

export type ApplicationsView = "waiting" | "approved" | "rejected" | "withdrawn" | "draft" | "any" | "invitations";

/** The view the queue opens on; it stays out of the URL. */
const DEFAULT_VIEW: ApplicationsView = "waiting";

const TABS: DataTableTab[] = [
  { id: "waiting", label: "Waiting" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
  { id: "withdrawn", label: "Withdrawn" },
  { id: "draft", label: "Drafts" },
  { id: "any", label: "All" },
  { id: "invitations", label: "Invitations" },
];

const SOURCE_FILTER: DataTableFilter[] = [
  {
    id: "source",
    label: "Applied from",
    type: "select",
    options: [
      { label: "Anywhere", value: "all" },
      ...Object.entries(APPLICATION_SOURCE_LABEL).map(([value, label]) => ({ label, value })),
    ],
  },
];

const INVITE_STATUS: Record<RiderInviteListRow["status"], { label: string; variant: "default" | "secondary" }> = {
  pending: { label: "Waiting", variant: "default" },
  used: { label: "Used", variant: "secondary" },
  expired: { label: "Expired", variant: "secondary" },
};

const SENT_VIA_LABEL: Record<string, string> = { email: "Email", sms: "Text" };

export function ApplicationsQueue({
  view,
  applications,
  invites,
  pagination,
  canInvite,
}: {
  view: ApplicationsView;
  /** The view's rows, fetched by the page: applications, or for "invitations" the invitations. */
  applications: RiderApplicationListRow[];
  invites: RiderInviteListRow[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  /** Review rider applications: the right that sends an invitation. */
  canInvite: boolean;
}) {
  const router = useRouter();
  const [inviting, setInviting] = useState(false);
  // The queue is worked oldest first, so its sort starts ascending.
  const list = useListNavigation<RiderApplicationListRow>({
    items: applications,
    pagination,
    filterIds: ["source"],
    defaultSortBy: view === "invitations" ? "createdAt" : "submittedAt",
    defaultSortOrder: view === "waiting" ? "asc" : "desc",
  });

  const header = buildAdminCommerceTableHeader({
    title: "Rider applications",
    addAction: canInvite
      ? {
          id: "invite",
          label: "Invite rider",
          icon: <Send className="h-4 w-4" />,
          variant: "default",
          onClick: () => setInviting(true),
        }
      : undefined,
  });

  const applicationColumns: DataTableColumn<RiderApplicationListRow>[] = [
    {
      id: "applicant",
      header: "Applicant",
      cell: (row) => (
        <PersonCell
          name={row.applicant.name}
          email={row.applicant.email}
          image={row.applicant.image}
          href={`/admin/rider-applications/${row.id}`}
        />
      ),
      className: "w-[260px]",
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <div className="flex items-center gap-2">
          <ApplicationStatusBadge status={row.status} />
          {row.rounds > 0 ? <span className="text-xs text-muted-foreground">round {row.rounds + 1}</span> : null}
        </div>
      ),
    },
    {
      id: "source",
      header: "Applied from",
      cell: (row) => APPLICATION_SOURCE_LABEL[row.source] ?? row.source,
    },
    {
      id: "documents",
      header: "Documents",
      cell: (row) => row.documents.toLocaleString(),
      className: "text-right tabular-nums",
    },
    {
      id: "reviewer",
      header: "Reviewer",
      cell: (row) => row.reviewer?.name ?? <span className="text-muted-foreground">—</span>,
    },
    {
      id: "submitted",
      header: "Submitted",
      cell: (row) => (
        <span className="text-sm text-muted-foreground">
          <ListTime iso={row.submittedAt} />
        </span>
      ),
    },
  ];

  const inviteColumns: DataTableColumn<RiderInviteListRow>[] = [
    {
      id: "invited",
      header: "Invited",
      cell: (invite) => <PersonCell name={invite.name} email={invite.email} />,
      className: "w-[260px]",
    },
    {
      id: "status",
      header: "Status",
      cell: (invite) => (
        <Badge variant={INVITE_STATUS[invite.status].variant}>{INVITE_STATUS[invite.status].label}</Badge>
      ),
    },
    {
      id: "sentVia",
      header: "Sent via",
      cell: (invite) =>
        invite.sentVia.length ? (
          invite.sentVia.map((channel) => SENT_VIA_LABEL[channel] ?? channel).join(", ")
        ) : (
          <span className="text-muted-foreground">Not sent</span>
        ),
    },
    {
      id: "invitedBy",
      header: "Invited by",
      cell: (invite) => invite.invitedBy.name,
    },
    {
      id: "expires",
      header: "Expires",
      cell: (invite) => (
        <span className="text-sm text-muted-foreground">
          <ListTime iso={invite.expiresAt} />
        </span>
      ),
    },
    {
      id: "application",
      header: "Application",
      cell: (invite) =>
        invite.applicationId ? (
          <Link href={`/admin/rider-applications/${invite.applicationId}`} className="hover:text-blue-600 hover:underline">
            Open
          </Link>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
  ];

  // Both views share the card: its title and action, the tabs, the search,
  // the sort and the pagination.
  const shared = {
    isLoading: list.isLoading,
    loadingMode: "rows" as const,
    title: header.title,
    actions: header.actions,
    tabs: TABS,
    activeTab: view,
    onTabChange: (id: string) => list.handleTabChange(id === DEFAULT_VIEW ? "all" : id),
    searchable: true,
    searchPlaceholder: "Search by name or email",
    searchValue: list.search,
    onSearchChange: list.handleSearchChange,
    toolbarActions: header.toolbarActions,
    toolbarLayout: header.toolbarLayout,
    tabsVariant: header.tabsVariant,
    filtersVariant: header.filtersVariant,
    appearance: header.appearance,
    stackedTopControls: header.stackedTopControls,
    showToolbarSortButton: header.showToolbarSortButton,
    sortColumn: list.sortBy,
    sortDirection: list.sortOrder,
    onSortChange: list.handleSortChange,
    pagination: list.pagination,
    onPageChange: list.handlePageChange,
    onPageSizeChange: list.handlePageSizeChange,
  };

  return (
    <>
      {view === "invitations" ? (
        <DataTable
          {...shared}
          data={invites}
          columns={inviteColumns}
          keyField="id"
          onRowClick={(invite) => {
            if (invite.applicationId) router.push(`/admin/rider-applications/${invite.applicationId}`);
          }}
          emptyMessage="No invitations sent yet."
          emptyDescription="An invitation is a one-time link to apply, by email and by text when you give a phone number."
          emptyIcon={<Mail className="h-8 w-8" />}
        />
      ) : (
        <DataTable
          {...shared}
          data={list.items}
          columns={applicationColumns}
          keyField="id"
          filters={SOURCE_FILTER}
          filterValues={list.filters}
          onFilterChange={list.handleFilterChange}
          onRowClick={(row) => router.push(`/admin/rider-applications/${row.id}`)}
          emptyMessage={view === "waiting" ? "Nothing is waiting for review." : "No applications here."}
          emptyDescription="People apply from the Rider app, the website or an invitation. Take one for review, then approve it, send it back for changes, or reject it."
          emptyIcon={<ClipboardList className="h-8 w-8" />}
        />
      )}

      {canInvite ? (
        <InviteDialog
          open={inviting}
          onOpenChange={setInviting}
          onSent={() => {
            setInviting(false);
            if (view === "invitations") list.refetch();
            else list.handleTabChange("invitations");
          }}
        />
      ) : null}
    </>
  );
}

function InviteDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; onSent: () => void }) {
  const locale = useLocale();
  const [form, setForm] = useState({ name: "", email: "", phone: "" });
  const [saving, setSaving] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const created = await apiClient.post<{ sentVia: string[]; link?: string }>(
        "/api/admin/rider-invites",
        { ...form, phone: form.phone || undefined, locale },
      );
      setForm({ name: "", email: "", phone: "" });
      if (created?.link) {
        // Neither email nor text could carry it: the manager passes it on.
        setLink(created.link);
        toast.success("Invitation created. Neither email nor text could send it, so copy the link below.");
      } else {
        toast.success(`Invitation sent by ${created?.sentVia?.join(" and ") || "email"}.`);
        props.onSent();
      }
    } catch (error) {
      toast.error(describeApiError(error, "The invitation could not be sent."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) setLink(null);
        props.onOpenChange(open);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Invite a rider</DialogTitle>
            <DialogDescription>
              They get a one-time link by email, and by text when you give a phone number. They are reviewed like
              everyone else.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="invite-name">Name</Label>
            <Input id="invite-name" required value={form.name} onChange={(event) => set("name")(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="invite-email">Email</Label>
            <Input
              id="invite-email"
              type="email"
              required
              value={form.email}
              onChange={(event) => set("email")(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="invite-phone">Phone (optional)</Label>
            <Input id="invite-phone" type="tel" value={form.phone} onChange={(event) => set("phone")(event.target.value)} />
          </div>
          {link ? (
            <div className="space-y-1.5">
              <Label htmlFor="invite-link">Link to pass on (shown once)</Label>
              <Input id="invite-link" readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>
              {link ? "Done" : "Cancel"}
            </Button>
            {!link ? (
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                Send invitation
              </Button>
            ) : null}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
