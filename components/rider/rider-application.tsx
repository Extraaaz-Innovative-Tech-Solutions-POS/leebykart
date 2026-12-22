"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CircleAlert, FileCheck2, FileUp, LogIn, PartyPopper } from "lucide-react";
import Link from "@/components/language/link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type {
  ApplicationDocument,
  ApplicationState,
  CannotApplyReason,
  FormField,
  FormStep,
} from "@/contracts/mobile/rider/v1/application";
import { apiClient, ApiClientError, describeApiError } from "@/lib/api/client";
import { buildLoginUrl } from "@/lib/auth/return-path";
import { fillWords, type RiderWebWords } from "@/lib/delivery/web-words";
import { RiderAccountContext } from "./rider-account-context";
import { GetRiderApp } from "./get-rider-app";
import type { RiderDoor } from "./rider-door";
import { RiderStatusTimeline } from "./rider-status-timeline";

/**
 * The website's "Become a rider" page (module spec §3, §19): the same
 * application the Rider app fills in, for visitors who have an account. The
 * form, its labels and its options come from the store (the application
 * state, already in the visitor's language); the words around it come from the
 * server as props (`lib/delivery/web-words.ts`).
 */

type Answers = Record<string, string | boolean | string[]>;
type Errors = Record<string, string[]>;

const APPLICATION_ENDPOINT = "/api/rider-application";

export interface RiderApplicationProps {
  locale: string;
  words: RiderWebWords;
  /** The token of an invitation link, to read the invitation and start from it. */
  inviteToken?: string;
  /** The store takes no applications through the website: do not ask a visitor to sign in for one. */
  closedToGuests?: boolean;
  /** Where the Rider app is listed: its buttons and QR code show after submitting and once approved. */
  door?: Pick<RiderDoor, "stores" | "scheme">;
  /**
   * Slot for the inline account step: what a visitor who is not
   * signed in sees in place of the sign-in prompt. Empty, the prompt shows.
   */
  accountStep?: ReactNode;
}

// ---- what the form holds -------------------------------------------------

/** The application the visitor can still change: a draft, or one sent back for changes. */
const editableOf = (state: ApplicationState) => (state.application?.canEdit ? state.application : undefined);

/** The answers to start from: the open application's, or an invitation's phone number. */
export function startingAnswers(state: ApplicationState): Answers {
  const open = editableOf(state);
  const answers: Answers = { ...(open?.answers ?? {}) };
  if (!open && state.invite?.phone && answers.phone === undefined) answers.phone = state.invite.phone;
  return answers;
}

/** The questions the applicant answers in words: not the account's own, not documents. */
const isQuestion = (field: FormField) => !field.fromAccount && field.type !== "document";

/** What to send to save: every question of the form, a blank answer as `null` so it clears. */
export function answersToSave(steps: readonly FormStep[], answers: Answers): Record<string, string | boolean | string[] | null> {
  const out: Record<string, string | boolean | string[] | null> = {};
  for (const step of steps) {
    for (const field of step.fields) {
      if (!isQuestion(field)) continue;
      const value = answers[field.key];
      const blank = value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
      out[field.key] = blank ? null : value;
    }
  }
  return out;
}

/**
 * The step's required questions still unanswered and required documents not
 * uploaded, as the server's `incompleteFields` counts them: a tick must be
 * ticked, a list must hold a choice. The account's own details are never asked.
 */
export function missingInStep(
  step: FormStep,
  answers: Answers,
  documents: readonly Pick<ApplicationDocument, "key">[],
): FormField[] {
  return step.fields.filter((field) => {
    if (!field.required || field.fromAccount) return false;
    if (field.type === "document") return !documents.some((document) => document.key === field.key);
    const value = answers[field.key];
    if (field.type === "checkbox") return value !== true;
    return value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
  });
}

/** An answer as the review step prints it. */
export function displayAnswer(field: FormField, value: Answers[string] | undefined): string {
  if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) return "";
  const labelOf = (option: string) => field.options.find((candidate) => candidate.value === option)?.label ?? option;
  if (Array.isArray(value)) return value.map(labelOf).join(", ");
  if (typeof value === "boolean") return value ? "✓" : "–";
  return field.type === "select" ? labelOf(value) : value;
}

async function postForm(path: string, body: FormData): Promise<void> {
  const response = await fetch(path, { method: "POST", body });
  const json = await response.json().catch(() => null);
  if (!response.ok || json?.success === false) {
    throw new ApiClientError(json?.message || response.statusText || "Request failed", {
      status: response.status,
      code: json?.code,
      errors: json?.errors,
      details: json?.details,
    });
  }
}

// ---- the page -------------------------------------------------------------

type Load = { kind: "loading" } | { kind: "guest" } | { kind: "failed" } | { kind: "ready"; state: ApplicationState };

export function RiderApplication({ locale, words, inviteToken, closedToGuests, door, accountStep }: RiderApplicationProps) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });

  // State is set only in the request's callbacks, so the effect below sets none of its own.
  const read = useCallback(
    () =>
      apiClient.get<ApplicationState>(APPLICATION_ENDPOINT, { query: { locale, invite: inviteToken } }).then(
        (state) => setLoad({ kind: "ready", state }),
        (error) => setLoad(error instanceof ApiClientError && error.status === 401 ? { kind: "guest" } : { kind: "failed" }),
      ),
    [locale, inviteToken],
  );

  useEffect(() => {
    void read();
  }, [read]);

  if (load.kind === "loading") {
    return (
      <div role="status" className="space-y-4">
        <span className="sr-only">{words.loading}</span>
        <div aria-hidden="true" className="flex gap-4">
          <Skeleton className="size-11 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2 pt-1">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        </div>
        <div aria-hidden="true" className="space-y-3">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      </div>
    );
  }
  if (load.kind === "guest") {
    if (closedToGuests) return <ClosedNotice words={words} />;
    if (!accountStep) return <SignInPrompt locale={locale} words={words} inviteToken={inviteToken} />;
    // Once the step has a session, the application is read again and continues here.
    return (
      <RiderAccountContext.Provider
        value={{
          onSignedIn: () => {
            setLoad({ kind: "loading" });
            void read();
          },
        }}
      >
        {accountStep}
      </RiderAccountContext.Provider>
    );
  }
  if (load.kind === "failed") {
    return (
      <div className="space-y-4 rounded-xl border border-destructive/30 bg-destructive/5 p-4">
        <p className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {words.loadFailed}
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setLoad({ kind: "loading" });
            void read();
          }}
        >
          {words.retry}
        </Button>
      </div>
    );
  }
  return (
    <RiderApplicationPanel
      locale={locale}
      words={words}
      inviteToken={inviteToken}
      door={door}
      state={load.state}
      onState={(state) => setLoad({ kind: "ready", state })}
    />
  );
}

function SignInPrompt({ locale, words, inviteToken }: Pick<RiderApplicationProps, "locale" | "words" | "inviteToken">) {
  const returnTo = `/${locale}/become-a-rider${inviteToken ? `?invite=${encodeURIComponent(inviteToken)}` : ""}`;
  return (
    <div className="space-y-5">
      <div className="flex gap-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-store-link">
          <LogIn aria-hidden="true" className="size-5" />
        </span>
        <div className="space-y-1">
          <h2 className="text-xl font-semibold tracking-tight">{words.signInTitle}</h2>
          <p className="text-sm text-muted-foreground">{words.signInBody}</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Button asChild size="lg" className="h-11">
          <Link href={buildLoginUrl(locale, returnTo)}>{words.signIn}</Link>
        </Button>
        <Button asChild size="lg" variant="outline" className="h-11">
          <Link href={`/${locale}/register?redirect=${encodeURIComponent(returnTo)}`}>{words.register}</Link>
        </Button>
      </div>
    </div>
  );
}

const STATUS_TONE = {
  draft: "secondary",
  submitted: "default",
  in_review: "default",
  changes_needed: "destructive",
  approved: "default",
  rejected: "destructive",
  withdrawn: "secondary",
} as const;

const date = (iso: string, locale: string) => {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleDateString(locale);
};

/** The page for a signed-in visitor: where their application stands, and the form while it is theirs to edit. */
export function RiderApplicationPanel({
  locale,
  words,
  inviteToken,
  door,
  state,
  onState,
}: RiderApplicationProps & { state: ApplicationState; onState: (state: ApplicationState) => void }) {
  const application = state.application;
  const editing = Boolean(application?.canEdit);
  const [starting, setStarting] = useState(false);
  const [confirmingWithdraw, setConfirmingWithdraw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const withdraw = async () => {
    setBusy(true);
    setFailure(null);
    try {
      onState(await apiClient.post<ApplicationState>(`${APPLICATION_ENDPOINT}/withdraw`, undefined, { query: { locale } }));
      setConfirmingWithdraw(false);
    } catch (error) {
      setFailure(describeApiError(error, words.failed));
    } finally {
      setBusy(false);
    }
  };

  const blocked = !editing && !state.canApply ? state.cannotApplyBecause : undefined;

  return (
    <div className="space-y-6">
      {application && !editing ? (
        <section className="space-y-4">
          <RiderStatusTimeline status={application.status} words={words} />
          {application.status === "submitted" || application.status === "in_review" || application.status === "approved" || application.status === "withdrawn" ? (
            <p className="text-sm text-muted-foreground">{words[`body.${application.status}` as const]}</p>
          ) : null}
          {application.status === "rejected" ? (
            <div className="space-y-1 text-sm text-muted-foreground">
              <p>{words["body.rejected"]}</p>
              {application.decisionReason ? <p>{fillWords(words.reason, { reason: application.decisionReason })}</p> : null}
            </div>
          ) : null}
          {application.canWithdraw ? (
            confirmingWithdraw ? (
              <div className="space-y-2">
                <p className="text-sm">{words.withdrawConfirm}</p>
                <div className="flex gap-2">
                  <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={() => void withdraw()}>
                    {words.withdrawYes}
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirmingWithdraw(false)}>
                    {words.withdrawNo}
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirmingWithdraw(true)}>
                {words.withdraw}
              </Button>
            )
          ) : null}
          {failure ? <p className="text-sm text-destructive">{failure}</p> : null}
        </section>
      ) : null}

      {door && application && !editing && (application.status === "submitted" || application.status === "in_review" || application.status === "approved") ? (
        <GetRiderApp words={words} door={door} />
      ) : null}

      {blocked ? <BlockedNotice reason={blocked} words={words} reapplyAt={state.reapplyAt} locale={locale} /> : null}

      {editing || (state.canApply && starting) ? (
        <Wizard locale={locale} words={words} inviteToken={inviteToken} state={state} onState={onState} />
      ) : null}

      {!editing && state.canApply && !starting ? (
        <section className="space-y-4">
          {state.invite ? (
            <p className="flex items-start gap-3 rounded-xl bg-primary/10 p-4 text-sm">
              <PartyPopper aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-store-link" />
              <span>{fillWords(words.invited, { name: state.invite.name })}</span>
            </p>
          ) : null}
          <Button type="button" size="lg" className="h-11 w-full" onClick={() => setStarting(true)}>
            {application ? words.apply : words.start}
          </Button>
        </section>
      ) : null}
    </div>
  );
}

function BlockedNotice({
  reason,
  words,
  reapplyAt,
  locale,
}: {
  reason: CannotApplyReason;
  words: RiderWebWords;
  reapplyAt?: string;
  locale: string;
}) {
  if (reason === "REAPPLY_LATER") {
    return <p className="text-sm text-muted-foreground">{fillWords(words.reapplyLater, { date: reapplyAt ? date(reapplyAt, locale) : "" })}</p>;
  }
  if (reason === "NOT_ELIGIBLE") return <p className="text-sm text-muted-foreground">{words.notEligible}</p>;
  if (reason === "ALREADY_A_RIDER") return <p className="text-sm text-muted-foreground">{words.alreadyRider}</p>;
  return <ClosedNotice words={words} />;
}

function ClosedNotice({ words }: { words: RiderWebWords }) {
  return (
    <Alert>
      <AlertTitle>{words.closedTitle}</AlertTitle>
      <AlertDescription>{words.closedBody}</AlertDescription>
    </Alert>
  );
}

// ---- the form -------------------------------------------------------------

function Wizard({
  locale,
  words,
  inviteToken,
  state,
  onState,
}: RiderApplicationProps & { state: ApplicationState; onState: (state: ApplicationState) => void }) {
  const steps = state.form.steps;
  const application = editableOf(state);
  const [answers, setAnswers] = useState<Answers>(() => startingAnswers(state));
  const [index, setIndex] = useState(0);
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const step = steps[Math.min(index, steps.length - 1)];
  const last = index >= steps.length - 1;
  const labelOf = (key: string) =>
    steps.flatMap((candidate) => candidate.fields).find((field) => field.key === key)?.label ?? key;

  const fail = (error: unknown) => {
    setNotice(describeApiError(error, words.failed));
    if (error instanceof ApiClientError && error.errors) setErrors(error.errors);
  };

  const set = (key: string, value: Answers[string]) => {
    setAnswers((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!(key in current)) return current;
      const { [key]: _answered, ...rest } = current;
      return rest;
    });
    setSaved(false);
  };

  /** Saves the answers (the first save starts the application) and answers with the new state. */
  const save = async (): Promise<ApplicationState | null> => {
    setBusy(true);
    setNotice(null);
    setErrors({});
    try {
      const next = await apiClient.put<ApplicationState>(
        APPLICATION_ENDPOINT,
        { answers: answersToSave(steps, answers), ...(inviteToken && !application ? { inviteToken } : {}) },
        { query: { locale } },
      );
      onState(next);
      setSaved(true);
      return next;
    } catch (error) {
      fail(error);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const upload = async (field: FormField, file: File, expiresOn: string) => {
    if (!application && !(await save())) return;
    setBusy(true);
    setNotice(null);
    setErrors({});
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("key", field.key);
      if (expiresOn) body.set("expiresOn", expiresOn);
      await postForm(`${APPLICATION_ENDPOINT}/documents?locale=${encodeURIComponent(locale)}`, body);
      onState(await apiClient.get<ApplicationState>(APPLICATION_ENDPOINT, { query: { locale } }));
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  /** Saves, then moves on only when the step's required questions and documents are all there. */
  const next = async () => {
    const savedState = await save();
    if (!savedState) return;
    const missing = missingInStep(step, answers, editableOf(savedState)?.documents ?? []);
    if (missing.length) {
      setErrors(Object.fromEntries(missing.map((field) => [field.key, [words.fieldRequired]])));
      setNotice(fillWords(words.missing, { items: missing.map((field) => field.label).join(", ") }));
      return;
    }
    setIndex((current) => Math.min(current + 1, steps.length - 1));
  };

  const submit = async () => {
    if (!(await save())) return;
    setBusy(true);
    try {
      onState(await apiClient.post<ApplicationState>(`${APPLICATION_ENDPOINT}/submit`, undefined, { query: { locale } }));
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  if (!step) return null;
  const resubmitting = application?.status === "changes_needed";
  const missing = Object.keys(errors).map(labelOf);

  return (
    <section className="space-y-5">
      {application?.changes ? (
        <Alert variant="destructive">
          <AlertTitle>{words.changesTitle}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 ps-5">
              {[...application.changes.fields, ...application.changes.documents].map((change) => (
                <li key={change.key}>
                  <strong>{change.label}</strong>: {change.note}
                </li>
              ))}
            </ul>
            {application.changes.note ? <p className="mt-2">{fillWords(words.changesNote, { note: application.changes.note })}</p> : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-muted-foreground tabular-nums">
            {fillWords(words.stepOf, { current: index + 1, total: steps.length })}
          </p>
          {application ? <Badge variant={STATUS_TONE[application.status]}>{words[`status.${application.status}` as const]}</Badge> : null}
        </div>
        {/* The words above, drawn: a segment per step, filled up to this one. */}
        <div aria-hidden="true" className="flex gap-1.5">
          {steps.map((candidate, position) => (
            <span
              key={candidate.key}
              className={position <= index ? "h-1.5 flex-1 rounded-full bg-primary" : "h-1.5 flex-1 rounded-full bg-muted"}
            />
          ))}
        </div>
        <h2 className="text-xl font-semibold tracking-tight">{step.label}</h2>
      </div>

      {step.kind === "review" ? (
        <Review steps={steps} answers={answers} words={words} documents={application?.documents ?? []} />
      ) : (
        <div className="space-y-4">
          {step.fields.map((field) => (
            <FieldInput
              key={field.key}
              field={field}
              words={words}
              value={answers[field.key]}
              account={state.applicant}
              error={errors[field.key]?.[0]}
              document={application?.documents.find((candidate) => candidate.key === field.key)}
              busy={busy}
              onChange={(value) => set(field.key, value)}
              onUpload={(file, expiresOn) => void upload(field, file, expiresOn)}
            />
          ))}
        </div>
      )}

      {notice ? <p className="text-sm text-destructive">{notice}</p> : null}
      {step.kind === "review" && missing.length ? (
        <p className="text-sm text-destructive">{fillWords(words.missing, { items: missing.join(", ") })}</p>
      ) : null}

      {/* Back at the start, the step's own action at the end; on a phone the action comes first. */}
      <div className="flex flex-col-reverse gap-3 border-t border-border/70 pt-5 sm:flex-row sm:items-center">
        {index > 0 ? (
          <Button type="button" variant="outline" disabled={busy} onClick={() => setIndex((current) => Math.max(current - 1, 0))}>
            {words.back}
          </Button>
        ) : null}
        <div className="flex flex-col-reverse gap-3 sm:ms-auto sm:flex-row sm:items-center">
          {saved ? <span className="text-center text-xs text-muted-foreground">{words.saved}</span> : null}
          {!last ? (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void save()}>
              {words.saveDraft}
            </Button>
          ) : null}
          {last ? (
            <Button type="button" disabled={busy} onClick={() => void submit()}>
              {resubmitting ? words.resubmit : words.submit}
            </Button>
          ) : (
            <Button type="button" disabled={busy} onClick={() => void next()}>
              {words.next}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

function Review({
  steps,
  answers,
  words,
  documents,
}: {
  steps: readonly FormStep[];
  answers: Answers;
  words: RiderWebWords;
  documents: readonly ApplicationDocument[];
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{words.reviewHelp}</p>
      <dl className="divide-y divide-border/70 rounded-xl border border-border/70">
        {steps
          .flatMap((step) => step.fields)
          .filter((field) => isQuestion(field) || field.type === "document")
          .map((field) => {
            const document = documents.find((candidate) => candidate.key === field.key);
            const value = field.type === "document" ? (document ? document.fileName : words.notUploaded) : displayAnswer(field, answers[field.key]) || "—";
            return (
              <div key={field.key} className="flex flex-col gap-0.5 px-4 py-3 text-sm sm:flex-row sm:justify-between sm:gap-4">
                <dt className="text-muted-foreground">{field.label}</dt>
                <dd className="break-words font-medium sm:text-end">{value}</dd>
              </div>
            );
          })}
      </dl>
    </div>
  );
}

function FieldInput({
  field,
  words,
  value,
  account,
  error,
  document,
  busy,
  onChange,
  onUpload,
}: {
  field: FormField;
  words: RiderWebWords;
  value: Answers[string] | undefined;
  account: ApplicationState["applicant"];
  error?: string;
  document?: ApplicationDocument;
  busy: boolean;
  onChange: (value: Answers[string]) => void;
  onUpload: (file: File, expiresOn: string) => void;
}) {
  const id = `rider-field-${field.key}`;
  const [expiresOn, setExpiresOn] = useState(document?.expiresOn ?? "");
  const text = typeof value === "string" ? value : "";

  const label = (
    <Label htmlFor={id}>
      {field.label}
      {field.required && !field.fromAccount ? <span className="text-muted-foreground"> · {words.required}</span> : null}
    </Label>
  );
  const help = (
    <>
      {field.helpText ? <p className="text-xs text-muted-foreground">{field.helpText}</p> : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </>
  );

  if (field.fromAccount) {
    const own = field.key === "email" ? account.email : field.key === "name" ? account.name : "";
    return (
      <div className="space-y-1.5">
        {label}
        <Input id={id} value={own} readOnly disabled />
        <p className="text-xs text-muted-foreground">{words.fromAccount}</p>
      </div>
    );
  }

  if (field.type === "document") {
    const asksExpiry = Boolean(field.document?.askExpiry);
    const accepts = field.document?.accepts?.join(",") ?? "image/*,application/pdf";
    return (
      <div className="space-y-3 rounded-xl border border-dashed border-border p-4">
        <div className="space-y-1.5">
          {label}
          {help}
          <p className="text-xs text-muted-foreground">{words.fileHelp}</p>
        </div>
        {document ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-sm">
            <FileCheck2 aria-hidden="true" className="size-4 shrink-0 text-store-link" />
            <span className="min-w-0 break-all">{fillWords(words.uploaded, { file: document.fileName })}</span>
            <Badge variant={document.review === "changes_requested" ? "destructive" : "secondary"}>
              {words[`docReview.${document.review}` as const]}
            </Badge>
            {document.note ? <span className="basis-full text-xs text-muted-foreground">{document.note}</span> : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{words.notUploaded}</p>
        )}
        {asksExpiry ? (
          <div className="space-y-1">
            <Label htmlFor={`${id}-expiry`}>{words.expiresOn}</Label>
            <Input id={`${id}-expiry`} type="date" value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} />
          </div>
        ) : null}
        <div>
          <Label
            htmlFor={id}
            className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-border bg-background px-4 text-sm font-medium transition-colors hover:bg-accent has-[+input:focus-visible]:ring-[3px] has-[+input:focus-visible]:ring-ring/50"
          >
            <FileUp aria-hidden="true" className="size-4" />
            {document ? words.replaceFile : words.chooseFile}
          </Label>
          <input
            id={id}
            type="file"
            className="sr-only"
            accept={accepts}
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onUpload(file, expiresOn);
            }}
          />
        </div>
      </div>
    );
  }

  if (field.type === "checkbox") {
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <Checkbox id={id} checked={value === true} onCheckedChange={(checked) => onChange(checked)} />
          {label}
        </div>
        {help}
      </div>
    );
  }

  if (field.type === "multiselect") {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">
          {field.label}
          {field.required ? <span className="text-muted-foreground"> · {words.required}</span> : null}
        </legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {field.options.map((option) => {
            const optionId = `${id}-${option.value}`;
            return (
              <div key={option.value} className="flex items-center gap-2">
                <Checkbox
                  id={optionId}
                  checked={chosen.includes(option.value)}
                  onCheckedChange={(checked) =>
                    onChange(checked ? [...chosen, option.value] : chosen.filter((candidate) => candidate !== option.value))
                  }
                />
                <Label htmlFor={optionId}>{option.label}</Label>
              </div>
            );
          })}
        </div>
        {help}
      </fieldset>
    );
  }

  if (field.type === "select") {
    return (
      <div className="space-y-1.5">
        {label}
        <NativeSelect id={id} className="w-full" value={text} onChange={(event) => onChange(event.target.value)}>
          <option value="">{field.placeholder ?? "—"}</option>
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
        {help}
      </div>
    );
  }

  if (field.type === "textarea") {
    return (
      <div className="space-y-1.5">
        {label}
        <Textarea id={id} value={text} placeholder={field.placeholder} onChange={(event) => onChange(event.target.value)} />
        {help}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {label}
      <Input
        id={id}
        type={field.type === "email" ? "email" : field.type === "phone" ? "tel" : field.type === "date" ? "date" : "text"}
        value={text}
        placeholder={field.placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      {help}
    </div>
  );
}
