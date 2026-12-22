import * as z from "zod";

/**
 * Becoming a rider (module spec §3). A person applies from this app, from the
 * store's website or by an invitation; the store reviews every application
 * before anyone delivers. The endpoints here are an applicant's, and an
 * applicant's session reaches nothing else of the Rider API but the device and
 * notification endpoints that let the app tell them how it went (§20): they
 * are an ordinary account until a reviewer approves them, and the same
 * account then signs in as a rider.
 *
 *   GET  /application             the form, my answers, my status and what to fix
 *   PUT  /application             save answers as a draft (creates the draft)
 *   POST /application/documents   one document, kept privately
 *   POST /application/submit      submit, or resubmit after changes
 *   POST /application/withdraw    withdraw before a decision
 *
 * The form is the store's own (Settings → Rider onboarding): its steps, fields
 * and documents come with the state, in the app's language, so the app draws
 * whatever the store set up. An answer is stored under its field's `key`; a
 * document is a file, kept beside the answers under the same key.
 */

export const APPLICATION_STATUSES = [
  "draft",
  "submitted",
  "in_review",
  "changes_needed",
  "approved",
  "rejected",
  "withdrawn",
] as const;
export const ApplicationStatus = z.enum(APPLICATION_STATUSES);
export type ApplicationStatus = z.infer<typeof ApplicationStatus>;

export const APPLICATION_SOURCES = ["app", "website", "invite"] as const;
export const ApplicationSource = z.enum(APPLICATION_SOURCES);
export type ApplicationSource = z.infer<typeof ApplicationSource>;

export const FORM_FIELD_TYPES = [
  "text",
  "textarea",
  "email",
  "phone",
  "date",
  "select",
  "multiselect",
  "checkbox",
  "document",
] as const;
export const FormFieldType = z.enum(FORM_FIELD_TYPES);
export type FormFieldType = z.infer<typeof FormFieldType>;

export const FormOption = z.object({ value: z.string(), label: z.string() });
export type FormOption = z.infer<typeof FormOption>;

/** What a document field takes. */
export const DocumentRule = z.object({
  /** Ask for the date the document runs out (`expiresOn` on upload). */
  askExpiry: z.boolean(),
  /** The rider is paused once it has expired. */
  neededForWork: z.boolean(),
  /** The file types accepted, as media types. */
  accepts: z.array(z.string()),
  maxBytes: z.number().int(),
});
export type DocumentRule = z.infer<typeof DocumentRule>;

export const FormField = z.object({
  key: z.string(),
  type: FormFieldType,
  label: z.string(),
  placeholder: z.string().optional(),
  helpText: z.string().optional(),
  required: z.boolean(),
  /** The account's own detail (name, email): shown, never asked for again. */
  fromAccount: z.boolean(),
  /** The choices of a `select` or `multiselect`; empty for every other type. */
  options: z.array(FormOption),
  document: DocumentRule.optional(),
});
export type FormField = z.infer<typeof FormField>;

export const FormStep = z.object({
  key: z.string(),
  /** `account` and `review` are the form's own; a step the store added is `custom`. */
  kind: z.enum(["account", "custom", "review"]),
  label: z.string(),
  fields: z.array(FormField),
});
export type FormStep = z.infer<typeof FormStep>;

export const ApplicationForm = z.object({ steps: z.array(FormStep) });
export type ApplicationForm = z.infer<typeof ApplicationForm>;

export const ApplicationDocument = z.object({
  key: z.string(),
  label: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  size: z.number().int(),
  /** `YYYY-MM-DD`. */
  expiresOn: z.string().optional(),
  uploadedAt: z.string(),
  review: z.enum(["pending", "accepted", "changes_requested"]),
  /** What the reviewer said about it, when they asked for another. */
  note: z.string().optional(),
});
export type ApplicationDocument = z.infer<typeof ApplicationDocument>;

/** One thing a reviewer asked to be fixed, with their note. */
export const RequestedChange = z.object({
  key: z.string(),
  label: z.string(),
  note: z.string(),
});
export type RequestedChange = z.infer<typeof RequestedChange>;

export const RequestedChanges = z.object({
  fields: z.array(RequestedChange),
  documents: z.array(RequestedChange),
  note: z.string().optional(),
  requestedAt: z.string(),
});
export type RequestedChanges = z.infer<typeof RequestedChanges>;

/** One round of review, kept: what the reviewer decided and said. */
export const ApplicationRound = z.object({
  number: z.number().int(),
  decision: z.enum(["changes_needed", "rejected", "approved"]),
  at: z.string(),
  note: z.string().optional(),
  reason: z.string().optional(),
  fields: z.array(RequestedChange),
  documents: z.array(RequestedChange),
});
export type ApplicationRound = z.infer<typeof ApplicationRound>;

export const ApplicationAnswer = z.union([z.string(), z.boolean(), z.array(z.string())]);

export const Application = z.object({
  id: z.string(),
  status: ApplicationStatus,
  source: ApplicationSource,
  answers: z.record(z.string(), ApplicationAnswer),
  documents: z.array(ApplicationDocument),
  /** What to fix before submitting again; present while the status is `changes_needed`. */
  changes: RequestedChanges.optional(),
  rounds: z.array(ApplicationRound),
  /** The reason, once rejected. */
  decisionReason: z.string().optional(),
  /** The keys of required questions and documents still missing, while it can be edited. */
  incomplete: z.array(z.string()),
  /** Answers and documents can be changed (a draft, or sent back for changes). */
  canEdit: z.boolean(),
  /** It can be withdrawn: before a decision. */
  canWithdraw: z.boolean(),
  submittedAt: z.string().optional(),
  decidedAt: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Application = z.infer<typeof Application>;

export const CANNOT_APPLY_REASONS = [
  /** Settings → Rider onboarding has applications off. */
  "APPLICATIONS_CLOSED",
  /** This way in (the app, the website, an invitation) is switched off. */
  "DOOR_CLOSED",
  /** Staff, seller and administrator accounts cannot apply. */
  "NOT_ELIGIBLE",
  "ALREADY_A_RIDER",
  /** A rejected applicant waits before applying again (`reapplyAt`). */
  "REAPPLY_LATER",
] as const;
export const CannotApplyReason = z.enum(CANNOT_APPLY_REASONS);
export type CannotApplyReason = z.infer<typeof CannotApplyReason>;

export const ApplicationState = z.object({
  form: ApplicationForm,
  applicant: z.object({
    name: z.string(),
    email: z.string(),
    phone: z.string().optional(),
  }),
  /** Their open application, else the latest one that ended; absent when they never applied. */
  application: Application.optional(),
  /**
   * A new application can be started now. False while one is open (carry it
   * on: see `application.canEdit`), once they are a rider, and when the
   * store's rules say no (`cannotApplyBecause`).
   */
  canApply: z.boolean(),
  cannotApplyBecause: CannotApplyReason.optional(),
  /** When a rejected applicant may apply again. */
  reapplyAt: z.string().optional(),
  /** An invitation's details to fill in, when the link's token was sent and is good. */
  invite: z
    .object({
      name: z.string(),
      email: z.string(),
      phone: z.string().optional(),
    })
    .optional(),
});
export type ApplicationState = z.infer<typeof ApplicationState>;

/** An invitation's one-time token, as the link carries it. */
const InviteToken = z.string().min(16).max(200);

export const ApplicationQuery = z.object({
  /** The token of an invitation link, to read its details before applying. */
  inviteToken: InviteToken.optional(),
});
export type ApplicationQuery = z.infer<typeof ApplicationQuery>;

/**
 * An answer: text, a tick, or a list for a multiple choice. A blank one
 * (`""`, `[]`, `null`) clears the answer.
 */
export const AnswerInput = z.union([z.string().max(2000), z.boolean(), z.array(z.string().max(100)).max(50), z.null()]);

export const SaveApplicationRequest = z.object({
  /** Only the answers to change: the others are kept. */
  answers: z.record(z.string().max(80), AnswerInput),
  /** Starts the application from an invitation; the account's email must be the invited one. */
  inviteToken: InviteToken.optional(),
});
export type SaveApplicationRequest = z.infer<typeof SaveApplicationRequest>;

/** The form `POST /application/documents` reads: the file, which document it is, its expiry date. */
export const ApplicationDocumentForm = z.object({
  file: z.unknown(),
  key: z.string().min(1).max(80),
  /** `YYYY-MM-DD`; required when the document's field asks for one. */
  expiresOn: z.string().max(10).optional(),
});

export const APPLICATION_REASONS = [
  ...CANNOT_APPLY_REASONS,
  /** They already have an application that is not decided. */
  "APPLICATION_EXISTS",
  /** The application is with the reviewers (or decided): it cannot be changed. */
  "APPLICATION_LOCKED",
  "APPLICATION_NOT_FOUND",
  /** A required question or document is missing (`errors` names them). */
  "APPLICATION_INCOMPLETE",
  "INVITE_INVALID",
  "INVITE_EXPIRED",
  "INVITE_USED",
  /** The invitation was sent to another email than this account's. */
  "INVITE_EMAIL_MISMATCH",
  "UNKNOWN_DOCUMENT",
  /** The document asks for its expiry date: send `expiresOn`. */
  "EXPIRY_REQUIRED",
  "EXPIRY_NOT_IN_FUTURE",
  "UPLOAD_MISSING",
  "UPLOAD_TYPE_NOT_ALLOWED",
  "UPLOAD_TOO_LARGE",
  /** The store has no private storage set up, so documents cannot be kept. */
  "UPLOAD_NOT_AVAILABLE",
] as const;
