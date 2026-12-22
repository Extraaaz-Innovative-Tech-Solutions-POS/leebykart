import { isValidLocale } from "@/config/i18n.config";
import { DEFAULT_STORE_NAME } from "@/config/branding.config";
import { ADMIN_AREA_PERMISSIONS as A } from "@/config/team-permissions.config";
import { getLocaleRouting } from "@/lib/i18n/locale-routing";
import { notifyPerson, notifyTeamMembers } from "@/lib/notifications/notifications";
import { NotificationType } from "@/models/notification.model";
import { getSettings } from "@/models/settings.model";
import { deliveryCopy, formatDay, riderLocale } from "./copy";

/**
 * Every message the rider onboarding sends (module spec §13): the applicant
 * told about each step, the rider reminded about a document, the team told of
 * what is waiting for them. Written in the recipient's language from the
 * `delivery` namespace (copy.ts). The person's own go to the Rider app and,
 * by email and text where the store can send them, to a page of the website
 * (`/become-a-rider` for an applicant). A notification never fails the change
 * that caused it.
 */

const APPLICANT_LINK = "/rider/application";
const DOCUMENTS_LINK = "/rider/documents";
const applicantWebLink = (locale: string) => `/${locale}/become-a-rider`;

/**
 * The language to write to someone in: the one they used last when it is one
 * the store serves, else a rider's app language, else the store's default.
 */
export async function personLocale(userId: unknown, preferred?: string | null): Promise<string> {
  const routing = await getLocaleRouting();
  if (preferred && isValidLocale(preferred) && (routing.enabled as string[]).includes(preferred)) return preferred;
  return riderLocale(userId);
}

/** A language the store serves, else its default: for someone with no account to ask. */
export async function localeOrDefault(preferred?: string | null): Promise<string> {
  const routing = await getLocaleRouting();
  return preferred && isValidLocale(preferred) && (routing.enabled as string[]).includes(preferred)
    ? preferred
    : routing.storeDefault;
}

const dateOnly = (date: Date) => date.toISOString().slice(0, 10);

/** The applicant's receipt, and the team told that an application is waiting (or waiting again). */
export async function notifyApplicationReceived(params: {
  applicationId: unknown;
  userId: string;
  name: string;
  locale?: string | null;
  /** It was sent back for changes and has come back. */
  resubmitted: boolean;
  /** How many times it has been submitted, to tell one time from the next. */
  submission: number;
}): Promise<void> {
  const settings = await getSettings();
  const locale = await personLocale(params.userId, params.locale);
  const say = await deliveryCopy(locale);
  const store = settings.general?.storeName || DEFAULT_STORE_NAME;
  const group = params.resubmitted ? "application.resubmitted" : "application.received";
  const values = { name: params.name.split(/\s+/)[0] ?? "", store };
  await notifyPerson({
    userId: params.userId,
    type: NotificationType.RIDER_APPLICATION,
    title: say(`${group}.title`),
    message: say(`${group}.message`, values),
    smsMessage: say(`${group}.sms`, values),
    link: APPLICANT_LINK,
    webLink: applicantWebLink(locale),
    dedupe: { "data.event": "application_received", "data.applicationId": String(params.applicationId), "data.submission": params.submission },
    data: { event: "application_received", applicationId: String(params.applicationId), submission: params.submission },
    settings,
  });
  await notifyTeamMembers({
    permissions: [A.VIEW_RIDER_APPLICATIONS, A.REVIEW_RIDER_APPLICATIONS],
    type: NotificationType.RIDER_APPLICATION,
    title: params.resubmitted ? "Rider application updated" : "New rider application",
    message: params.resubmitted
      ? `${params.name} sent their rider application back with the changes you asked for.`
      : `${params.name} applied to become a rider.`,
    link: `/admin/rider-applications/${String(params.applicationId)}`,
    dedupe: { "data.event": "application_received_team", "data.applicationId": String(params.applicationId), "data.submission": params.submission },
    data: { event: "application_received_team", applicationId: String(params.applicationId), submission: params.submission },
    settings,
  });
}

/** The applicant told what to fix: each field and document the reviewer marked, and their notes. */
export async function notifyApplicationChanges(params: {
  applicationId: unknown;
  userId: string;
  locale?: string | null;
  round: number;
  /** The names of what to fix, as the applicant sees them. */
  items: string[];
  note?: string;
}): Promise<void> {
  const locale = await personLocale(params.userId, params.locale);
  const say = await deliveryCopy(locale);
  const items = params.items.join(", ");
  const values = { items, note: params.note ?? "" };
  await notifyPerson({
    userId: params.userId,
    type: NotificationType.RIDER_APPLICATION,
    title: say("application.changes.title"),
    message: say(
      params.note ? (items ? "application.changes.messageNote" : "application.changes.messageNoteOnly") : "application.changes.message",
      values,
    ),
    link: APPLICANT_LINK,
    webLink: applicantWebLink(locale),
    dedupe: { "data.event": "application_changes", "data.applicationId": String(params.applicationId), "data.round": params.round },
    data: { event: "application_changes", applicationId: String(params.applicationId), round: params.round },
  });
}

/** The applicant told the decision: welcome and how to sign in, or the reason and when to apply again. */
export async function notifyApplicationDecision(params: {
  applicationId: unknown;
  userId: string;
  name: string;
  locale?: string | null;
  decision: "approved" | "rejected";
  reason?: string;
  reapplyAt?: Date | null;
}): Promise<void> {
  const locale = await personLocale(params.userId, params.locale);
  const say = await deliveryCopy(locale);
  const settings = await getSettings();
  const values = {
    name: params.name.split(/\s+/)[0] ?? "",
    store: settings.general?.storeName || DEFAULT_STORE_NAME,
    reason: params.reason ?? "",
    date: params.reapplyAt ? formatDay(params.reapplyAt, locale) : "",
  };
  const key =
    params.decision === "approved"
      ? "application.approved"
      : params.reapplyAt
        ? "application.rejected.again"
        : "application.rejected";
  await notifyPerson({
    userId: params.userId,
    type: NotificationType.RIDER_APPLICATION,
    title: say(params.decision === "approved" ? "application.approved.title" : "application.rejected.title"),
    message: say(`${key}.message`, values),
    smsMessage: say(`${key}.sms`, values),
    link: APPLICANT_LINK,
    webLink: applicantWebLink(locale),
    dedupe: { "data.event": `application_${params.decision}`, "data.applicationId": String(params.applicationId) },
    data: { event: `application_${params.decision}`, applicationId: String(params.applicationId) },
    settings,
  });
}

/**
 * A rider reminded that a document is about to expire, or has (module spec
 * §3, §13) — and, for a document needed for work, that they cannot go on duty
 * or get new jobs until it is renewed. Once per reminder day, and once at expiry.
 */
export async function notifyRiderOfDocumentExpiry(params: {
  riderId: string;
  documentId: unknown;
  label: string;
  expiresOn: Date;
  /** Days left; zero or less once it has expired. */
  daysLeft: number;
  expired: boolean;
  neededForWork: boolean;
  /** The reminder day this is for (30, 7); absent at expiry. */
  reminderDay?: number;
}): Promise<void> {
  const locale = await personLocale(params.riderId);
  const say = await deliveryCopy(locale);
  const values = { document: params.label, date: formatDay(params.expiresOn, locale), days: Math.max(params.daysLeft, 0) };
  const expiresOn = dateOnly(params.expiresOn);
  const key = params.expired
    ? params.neededForWork
      ? "document.expired.message"
      : "document.expired.messageOptional"
    : "document.expiring.message";
  await notifyPerson({
    userId: params.riderId,
    type: NotificationType.RIDER_DOCUMENT,
    title: say(params.expired ? "document.expired.title" : "document.expiring.title", values),
    message: say(key, values),
    link: DOCUMENTS_LINK,
    dedupe: {
      "data.event": params.expired ? "document_expired" : "document_expiring",
      "data.documentId": String(params.documentId),
      "data.expiresOn": expiresOn,
      ...(params.reminderDay ? { "data.reminderDay": params.reminderDay } : {}),
    },
    data: {
      event: params.expired ? "document_expired" : "document_expiring",
      documentId: String(params.documentId),
      expiresOn,
      ...(params.reminderDay ? { reminderDay: params.reminderDay } : {}),
    },
  });
}

/** The reviewers reminded of a rider's document (or that the rider is now paused for it). */
export async function notifyTeamOfDocumentExpiry(params: {
  riderId: string;
  riderName: string;
  documentId: unknown;
  label: string;
  expiresOn: Date;
  expired: boolean;
  paused: boolean;
  reminderDay?: number;
}): Promise<void> {
  const date = dateOnly(params.expiresOn);
  await notifyTeamMembers({
    permissions: [A.VIEW_RIDER_APPLICATIONS, A.REVIEW_RIDER_APPLICATIONS, A.ASSIGN_RIDERS],
    type: NotificationType.RIDER_DOCUMENT,
    title: params.expired ? "A rider's document expired" : "A rider's document expires soon",
    message: params.expired
      ? `${params.riderName}'s ${params.label} expired on ${date}.${params.paused ? " They are paused until they renew it." : ""}`
      : `${params.riderName}'s ${params.label} expires on ${date}.`,
    link: `/admin/riders/${params.riderId}?tab=documents`,
    dedupe: {
      "data.event": params.expired ? "document_expired_team" : "document_expiring_team",
      "data.documentId": String(params.documentId),
      "data.expiresOn": date,
      ...(params.reminderDay ? { "data.reminderDay": params.reminderDay } : {}),
    },
    data: {
      event: params.expired ? "document_expired_team" : "document_expiring_team",
      documentId: String(params.documentId),
      expiresOn: date,
      ...(params.reminderDay ? { reminderDay: params.reminderDay } : {}),
    },
  });
}

/** The reviewers told a renewal is waiting for them. */
export async function notifyTeamOfRenewal(params: {
  riderId: string;
  riderName: string;
  documentId: unknown;
  label: string;
  /** Tells one upload from the next. */
  uploadedAt: Date;
}): Promise<void> {
  await notifyTeamMembers({
    permissions: [A.REVIEW_RIDER_APPLICATIONS],
    type: NotificationType.RIDER_DOCUMENT,
    title: "A renewed document to review",
    message: `${params.riderName} uploaded a renewed ${params.label}.`,
    link: `/admin/riders/${params.riderId}?tab=documents`,
    dedupe: {
      "data.event": "renewal_uploaded",
      "data.documentId": String(params.documentId),
      "data.uploadedAt": params.uploadedAt.toISOString(),
    },
    data: { event: "renewal_uploaded", documentId: String(params.documentId), uploadedAt: params.uploadedAt.toISOString() },
  });
}

/** The rider told whether their renewed document was accepted (and so whether the pause lifted). */
export async function notifyRiderOfRenewalDecision(params: {
  riderId: string;
  documentId: unknown;
  label: string;
  accepted: boolean;
  note?: string;
  /** Tells one decision from the next. */
  decidedAt: Date;
}): Promise<void> {
  const locale = await personLocale(params.riderId);
  const say = await deliveryCopy(locale);
  const group = params.accepted ? "document.accepted" : "document.rejected";
  await notifyPerson({
    userId: params.riderId,
    type: NotificationType.RIDER_DOCUMENT,
    title: say(`${group}.title`, { document: params.label }),
    message: say(!params.accepted && params.note ? "document.rejected.messageNote" : `${group}.message`, {
      document: params.label,
      note: params.note ?? "",
    }),
    link: DOCUMENTS_LINK,
    dedupe: {
      "data.event": `renewal_${params.accepted ? "accepted" : "rejected"}`,
      "data.documentId": String(params.documentId),
      "data.decidedAt": params.decidedAt.toISOString(),
    },
    data: { event: `renewal_${params.accepted ? "accepted" : "rejected"}`, documentId: String(params.documentId) },
  });
}
