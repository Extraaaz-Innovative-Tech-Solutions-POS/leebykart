"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ExternalLink, Loader2 } from "lucide-react";
import { useLocale } from "next-intl";
import Link from "@/components/language/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast-notification";
import { apiClient, ApiClientError, describeApiError } from "@/lib/api/client";
import { ApplicationStatusBadge, APPLICATION_SOURCE_LABEL } from "./applications-queue";

/**
 * One rider application for its reviewer (/admin/rider-applications/{id},
 * module spec §3, §19): the applicant's answers laid out by the store's form,
 * their documents, every round of review so far, and the three things a
 * reviewer can do once they have taken it: approve (choosing where the rider
 * works and what they are paid on), send it back with notes on what to fix, or
 * reject it with a reason. Plain English like the rest of Delivery.
 */

interface DocumentView {
  id: string;
  key: string;
  fileName: string;
  mimeType: string;
  size: number;
  expiresOn?: string;
  neededForWork: boolean;
  uploadedAt: string;
  review: "pending" | "accepted" | "changes_requested";
  note?: string;
  url: string;
}

interface FieldView {
  key: string;
  label: string;
  type: string;
  required: boolean;
  value?: string | boolean | null;
  document?: DocumentView | null;
}

interface Person {
  id: string;
  name: string;
  email?: string;
}

export interface ApplicationDetail {
  id: string;
  status: string;
  source: string;
  applicant: Person & { phone?: string };
  steps: Array<{ key: string; label: string; fields: FieldView[] }>;
  changes?: { fields: Array<{ key: string; note: string }>; documents: Array<{ key: string; note: string }>; note?: string; requestedAt: string };
  rounds: Array<{
    number: number;
    decision: string;
    at: string;
    by: Person;
    note?: string;
    reason?: string;
    fields: Array<{ key: string; label: string; note: string }>;
    documents: Array<{ key: string; label: string; note: string }>;
  }>;
  review?: { by: Person; at: string };
  decision?: { decision: string; by: Person; at: string; reason?: string; branchIds?: string[]; zoneIds?: string[]; payPlanId?: string };
  invite?: { name: string; email: string; sentVia: string[]; createdAt: string };
  locale?: string;
  reapplyAt?: string;
  submittedAt?: string;
  decidedAt?: string;
  createdAt: string;
  options: {
    branches: Array<{ id: string; name: string }>;
    zones: Array<{ id: string; name: string }>;
    payPlans: Array<{ id: string; name: string; isDefault: boolean }>;
  };
  suggested: { branchIds: string[]; zoneIds: string[]; payPlanId?: string };
  defaults: { maxActiveJobs: number; cashLimit: number };
  actions: { canTake: boolean; canDecide: boolean; takenBy?: string; open: boolean };
}

const REVIEW_LABEL = { pending: "Waiting", accepted: "Accepted", changes_requested: "Needs another" } as const;
const DECISION_LABEL: Record<string, string> = {
  changes_needed: "Sent back for changes",
  rejected: "Rejected",
  approved: "Approved",
};

type Dialogs = "approve" | "changes" | "reject" | null;

export function ApplicationReview({ id }: { id: string }) {
  const locale = useLocale();
  const [detail, setDetail] = useState<ApplicationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialogs>(null);

  const load = useCallback(
    () =>
      apiClient
        .get<ApplicationDetail>(`/api/admin/rider-applications/${id}`)
        .then(setDetail, (error) => toast.error(describeApiError(error, "The application could not be loaded.")))
        .finally(() => setLoading(false)),
    [id],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const take = async (takeOver: boolean) => {
    setBusy(true);
    try {
      await apiClient.post(`/api/admin/rider-applications/${id}/review`, takeOver ? { takeOver: true } : {});
      toast.success("It is yours to decide.");
      await load();
    } catch (error) {
      toast.error(describeApiError(error, "You could not take this application."));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !detail) {
    return (
      <div className="text-muted-foreground flex items-center justify-center gap-2 py-16 text-sm">
        <Loader2 className="size-4 animate-spin" />
        Loading…
      </div>
    );
  }
  if (!detail) return <p className="text-muted-foreground py-16 text-center text-sm">This application was not found.</p>;

  const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(locale) : "—");

  return (
    <div className="space-y-4">
      <Link href="/admin/rider-applications" className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline">
        <ArrowLeft className="size-4" />
        All applications
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{detail.applicant.name}</h1>
            <ApplicationStatusBadge status={detail.status} />
          </div>
          <p className="text-muted-foreground text-sm">
            {[detail.applicant.email, detail.applicant.phone].filter(Boolean).join(" · ")}
          </p>
          <p className="text-muted-foreground text-sm">
            Applied from {APPLICATION_SOURCE_LABEL[detail.source] ?? detail.source} · submitted {when(detail.submittedAt)}
            {detail.review ? ` · taken by ${detail.review.by.name}` : ""}
          </p>
          {detail.invite ? (
            <p className="text-muted-foreground text-sm">
              Invited as {detail.invite.name} ({detail.invite.email}) by {detail.invite.sentVia.join(" and ") || "link"}.
            </p>
          ) : null}
        </div>

        {detail.actions.open ? (
          <div className="flex flex-wrap items-center gap-2">
            {detail.actions.canTake ? (
              <Button size="sm" disabled={busy} onClick={() => void take(Boolean(detail.actions.takenBy))}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {detail.actions.takenBy ? "Take over" : "Take for review"}
              </Button>
            ) : null}
            {detail.actions.canDecide ? (
              <>
                <Button size="sm" onClick={() => setDialog("approve")}>
                  Approve
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDialog("changes")}>
                  Ask for changes
                </Button>
                <Button size="sm" variant="destructive" onClick={() => setDialog("reject")}>
                  Reject
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {detail.status === "submitted" && detail.actions.canTake ? (
        <p className="text-muted-foreground text-sm">Take it for review first, so nobody else decides it while you look.</p>
      ) : null}
      {detail.status === "in_review" && !detail.actions.canDecide && detail.review ? (
        <p className="text-muted-foreground text-sm">{detail.review.by.name} is reviewing this application.</p>
      ) : null}

      {detail.changes ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Waiting for the applicant to fix</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {[...detail.changes.fields, ...detail.changes.documents].map((item) => (
              <p key={item.key}>
                <strong>{labelOf(detail, item.key)}</strong>: {item.note}
              </p>
            ))}
            {detail.changes.note ? <p className="text-muted-foreground">{detail.changes.note}</p> : null}
          </CardContent>
        </Card>
      ) : null}

      {detail.steps.map((step) => (
        <Card key={step.key}>
          <CardHeader>
            <CardTitle className="text-base">{step.label}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              {step.fields.map((field) => (
                <div key={field.key} className="flex flex-col gap-1 py-2.5 text-sm sm:flex-row sm:justify-between sm:gap-6">
                  <dt className="text-muted-foreground sm:w-1/3">
                    {field.label}
                    {field.required ? <span className="text-muted-foreground/70"> *</span> : null}
                  </dt>
                  <dd className="min-w-0 break-words sm:w-2/3 sm:text-right">
                    {field.type === "document" || field.document !== undefined ? (
                      <DocumentLine field={field} locale={locale} />
                    ) : field.value === true ? (
                      "Yes"
                    ) : field.value === false ? (
                      "No"
                    ) : (
                      field.value || <span className="text-muted-foreground">Not answered</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      ))}

      {detail.rounds.length ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Review history</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {detail.rounds.map((round) => (
              <div key={round.number} className="space-y-0.5">
                <p className="font-medium">
                  {DECISION_LABEL[round.decision] ?? round.decision}{" "}
                  <span className="text-muted-foreground font-normal">
                    by {round.by.name} · {when(round.at)}
                  </span>
                </p>
                {round.reason ? <p>Reason: {round.reason}</p> : null}
                {round.note ? <p className="text-muted-foreground">{round.note}</p> : null}
                {[...round.fields, ...round.documents].map((item) => (
                  <p key={item.key} className="text-muted-foreground">
                    {item.label}: {item.note}
                  </p>
                ))}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {detail.status === "approved" && detail.decision ? (
        <p className="text-muted-foreground text-sm">
          Approved by {detail.decision.by.name} on {when(detail.decidedAt)}.{" "}
          <Link href={`/admin/riders/${detail.applicant.id}`} className="underline">
            Open the rider
          </Link>
        </p>
      ) : null}
      {detail.status === "rejected" && detail.reapplyAt ? (
        <p className="text-muted-foreground text-sm">They may apply again from {new Date(detail.reapplyAt).toLocaleDateString(locale)}.</p>
      ) : null}

      <ApproveDialog detail={detail} open={dialog === "approve"} onClose={() => setDialog(null)} onDone={() => void load()} />
      <ChangesDialog detail={detail} open={dialog === "changes"} onClose={() => setDialog(null)} onDone={() => void load()} />
      <RejectDialog detail={detail} open={dialog === "reject"} onClose={() => setDialog(null)} onDone={() => void load()} />
    </div>
  );
}

function labelOf(detail: ApplicationDetail, key: string): string {
  for (const step of detail.steps) {
    const field = step.fields.find((candidate) => candidate.key === key);
    if (field) return field.label;
  }
  return key;
}

function DocumentLine({ field, locale }: { field: FieldView; locale: string }) {
  const document = field.document;
  if (!document) return <span className="text-muted-foreground">Not uploaded</span>;
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <a href={document.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium hover:underline">
        {document.fileName}
        <ExternalLink className="size-3.5" />
      </a>
      <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
        <Badge variant={document.review === "changes_requested" ? "destructive" : "secondary"}>{REVIEW_LABEL[document.review]}</Badge>
        {document.neededForWork ? <Badge variant="outline">Needed for work</Badge> : null}
        {document.expiresOn ? (
          <span className="text-muted-foreground text-xs">expires {new Date(`${document.expiresOn}T00:00:00Z`).toLocaleDateString(locale, { timeZone: "UTC" })}</span>
        ) : null}
      </div>
      {document.note ? <span className="text-muted-foreground text-xs">{document.note}</span> : null}
    </div>
  );
}

/** Runs a decision and reports it; closes the dialog when it went through. */
function useDecision(detail: ApplicationDetail, onClose: () => void, onDone: () => void) {
  const [saving, setSaving] = useState(false);
  const decide = async (body: Record<string, unknown>, success: string) => {
    setSaving(true);
    try {
      await apiClient.post(`/api/admin/rider-applications/${detail.id}/decision`, body);
      toast.success(success);
      onClose();
      onDone();
    } catch (error) {
      const message = error instanceof ApiClientError && error.code === "CONFLICT" ? error.message : describeApiError(error, "The decision could not be saved.");
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };
  return { saving, decide };
}

function ApproveDialog(props: { detail: ApplicationDetail; open: boolean; onClose: () => void; onDone: () => void }) {
  const { detail } = props;
  const [branchIds, setBranchIds] = useState<string[]>(detail.suggested.branchIds);
  const [zoneIds, setZoneIds] = useState<string[]>(detail.suggested.zoneIds);
  const [payPlanId, setPayPlanId] = useState(detail.suggested.payPlanId ?? "");
  const [maxActiveJobs, setMaxActiveJobs] = useState("");
  const [cashLimit, setCashLimit] = useState("");
  const [note, setNote] = useState("");
  const { saving, decide } = useDecision(detail, props.onClose, props.onDone);

  const toggle = (list: string[], setList: (next: string[]) => void, value: string) =>
    setList(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);

  return (
    <Dialog open={props.open} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Approve {detail.applicant.name}</DialogTitle>
          <DialogDescription>
            They become a rider and sign in to the Rider app with the account they applied with. Choose where they work
            and what they are paid on.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Choice
            title="Branches they work at"
            hint="None means any branch."
            options={detail.options.branches}
            chosen={branchIds}
            onToggle={(value) => toggle(branchIds, setBranchIds, value)}
          />
          <Choice
            title="Zones they cover"
            hint="None means any zone."
            options={detail.options.zones}
            chosen={zoneIds}
            onToggle={(value) => toggle(zoneIds, setZoneIds, value)}
          />
          <div className="space-y-1.5">
            <Label htmlFor="approve-plan">Pay plan</Label>
            <NativeSelect id="approve-plan" className="w-full" value={payPlanId} onChange={(event) => setPayPlanId(event.target.value)}>
              <option value="">The store&apos;s default plan</option>
              {detail.options.payPlans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name}
                  {plan.isDefault ? " (default)" : ""}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="approve-jobs">Jobs at once</Label>
              <Input
                id="approve-jobs"
                type="number"
                min={1}
                max={50}
                placeholder={String(detail.defaults.maxActiveJobs)}
                value={maxActiveJobs}
                onChange={(event) => setMaxActiveJobs(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="approve-cash">Cash limit</Label>
              <Input
                id="approve-cash"
                type="number"
                min={0}
                placeholder={String(detail.defaults.cashLimit)}
                value={cashLimit}
                onChange={(event) => setCashLimit(event.target.value)}
              />
            </div>
          </div>
          <p className="text-muted-foreground text-xs">Left empty, they follow the store&apos;s settings (the grey numbers).</p>
          <div className="space-y-1.5">
            <Label htmlFor="approve-note">Note (optional)</Label>
            <Textarea id="approve-note" value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={saving}
            onClick={() =>
              void decide(
                {
                  type: "approve",
                  branchIds,
                  zoneIds,
                  ...(payPlanId ? { payPlanId } : {}),
                  ...(maxActiveJobs ? { maxActiveJobs: Number(maxActiveJobs) } : {}),
                  ...(cashLimit ? { cashLimit: Number(cashLimit) } : {}),
                  ...(note.trim() ? { note: note.trim() } : {}),
                },
                "Approved. They are a rider now.",
              )
            }
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Approve
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Choice(props: {
  title: string;
  hint: string;
  options: Array<{ id: string; name: string }>;
  chosen: string[];
  onToggle: (id: string) => void;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">{props.title}</legend>
      {props.options.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing set up yet.</p>
      ) : (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {props.options.map((option) => (
            <div key={option.id} className="flex items-center gap-2">
              <Checkbox
                id={`choice-${props.title}-${option.id}`}
                checked={props.chosen.includes(option.id)}
                onCheckedChange={() => props.onToggle(option.id)}
              />
              <Label htmlFor={`choice-${props.title}-${option.id}`}>{option.name}</Label>
            </div>
          ))}
        </div>
      )}
      <p className="text-muted-foreground text-xs">{props.hint}</p>
    </fieldset>
  );
}

function ChangesDialog(props: { detail: ApplicationDetail; open: boolean; onClose: () => void; onDone: () => void }) {
  const { detail } = props;
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState("");
  const { saving, decide } = useDecision(detail, props.onClose, props.onDone);
  const fields = detail.steps.flatMap((step) => step.fields);
  const documents = fields.filter((field) => field.type === "document");
  const questions = fields.filter((field) => field.type !== "document");
  const entries = (list: FieldView[]) =>
    list.filter((field) => notes[field.key]?.trim()).map((field) => ({ key: field.key, note: notes[field.key]!.trim() }));
  const picked = entries(questions).length + entries(documents).length;

  const row = (field: FieldView) => (
    <div key={field.key} className="space-y-1">
      <Label htmlFor={`change-${field.key}`}>{field.label}</Label>
      <Input
        id={`change-${field.key}`}
        placeholder="What to fix (leave empty if it is fine)"
        maxLength={1000}
        value={notes[field.key] ?? ""}
        onChange={(event) => setNotes((current) => ({ ...current, [field.key]: event.target.value }))}
      />
    </div>
  );

  return (
    <Dialog open={props.open} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Ask {detail.applicant.name} for changes</DialogTitle>
          <DialogDescription>
            Write a note against each answer or document to fix. They are told, fix those and send it again.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {questions.length ? <div className="space-y-3">{questions.map(row)}</div> : null}
          {documents.length ? (
            <div className="space-y-3">
              <p className="text-sm font-medium">Documents</p>
              {documents.map(row)}
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="change-general">A note for them (optional)</Label>
            <Textarea id="change-general" value={general} maxLength={2000} onChange={(event) => setGeneral(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={saving || (picked === 0 && !general.trim())}
            onClick={() =>
              void decide(
                {
                  type: "changes_needed",
                  fields: entries(questions),
                  documents: entries(documents),
                  ...(general.trim() ? { note: general.trim() } : {}),
                },
                "Sent back for changes.",
              )
            }
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Send back
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog(props: { detail: ApplicationDetail; open: boolean; onClose: () => void; onDone: () => void }) {
  const { detail } = props;
  const [reason, setReason] = useState("");
  const { saving, decide } = useDecision(detail, props.onClose, props.onDone);

  return (
    <Dialog open={props.open} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reject {detail.applicant.name}</DialogTitle>
          <DialogDescription>
            They are told, with this reason, and may apply again after the waiting period in Settings → Rider onboarding.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="reject-reason">Reason</Label>
          <Textarea id="reject-reason" required value={reason} maxLength={2000} onChange={(event) => setReason(event.target.value)} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={saving || reason.trim().length < 3}
            onClick={() => void decide({ type: "reject", reason: reason.trim() }, "Rejected.")}
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Reject
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
