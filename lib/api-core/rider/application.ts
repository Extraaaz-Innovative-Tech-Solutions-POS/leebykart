import {
  ApplicationDocument,
  ApplicationDocumentForm,
  ApplicationQuery,
  ApplicationState,
  APPLICATION_REASONS,
  SaveApplicationRequest,
} from "@/contracts/mobile/rider/v1/application";
import { defineRoute } from "@/lib/api-core/registry";
import { APP_UPLOAD_BODY_BYTES } from "@/lib/media-upload/shopper-uploads";
import { requireRiderApplicant } from "@/lib/delivery/applicant-access";
import {
  attachApplicationDocument,
  loadApplicantAccount,
  readApplicantState,
  saveApplication,
  submitApplication,
  withdrawApplication,
} from "@/lib/delivery/application";
import { documentLabels, presentApplicationDocument, presentState } from "@/lib/delivery/application-view";
import { deliveryCopy } from "@/lib/delivery/copy";

/**
 * An applicant's endpoints (module spec §3, §19). The Rider app signs in
 * riders and applicants, and an applicant's session reaches only these, the
 * device and the notification endpoints. Each answers with the whole
 * application state, so the screen redraws from one response.
 */
const reasons = { values: APPLICATION_REASONS };

/** The state a screen draws from, for the signed-in person. */
async function stateOf(userId: string, locale: string, inviteToken?: string) {
  return presentState(
    await readApplicantState({ userId, source: "app", inviteToken }),
    await deliveryCopy(locale),
  );
}

export const riderApplicationGetRoute = defineRoute({
  id: "application.get",
  method: "GET",
  path: "/application",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:application:get", preset: "lenient" },
  demo: "default",
  reasons,
  input: ApplicationQuery,
  output: ApplicationState,
  handler: async ({ session, input, locale }) => {
    const who = await requireRiderApplicant(session);
    return stateOf(who.userId, locale, input.inviteToken);
  },
});

export const riderApplicationSaveRoute = defineRoute({
  id: "application.save",
  method: "PUT",
  path: "/application",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:application:save", preset: "moderate" },
  demo: "block-mutations",
  idempotency: "required",
  reasons,
  input: SaveApplicationRequest,
  output: ApplicationState,
  handler: async ({ session, input, locale }) => {
    const who = await requireRiderApplicant(session);
    await saveApplication({
      account: await loadApplicantAccount(who.userId),
      source: "app",
      locale,
      answers: input.answers,
      inviteToken: input.inviteToken,
    });
    return stateOf(who.userId, locale);
  },
});

/**
 * POST /application/documents: one document, kept privately, for the form
 * field named by `key`. A form request, so no Idempotency-Key (the file's
 * bytes are not part of a form request's key); sending the same document
 * again replaces it, which is what a retry should do.
 */
export const riderApplicationDocumentRoute = defineRoute({
  id: "application.documents.upload",
  method: "POST",
  path: "/application/documents",
  auth: "user",
  cache: { kind: "private" },
  status: 201,
  rateLimit: { bucket: "rider:application:documents", preset: "moderate" },
  demo: "block-mutations",
  form: { maxBytes: APP_UPLOAD_BODY_BYTES, files: ["file"] },
  reasons,
  input: ApplicationDocumentForm,
  output: ApplicationDocument,
  handler: async ({ session, input, locale }) => {
    const who = await requireRiderApplicant(session);
    const { document, form } = await attachApplicationDocument({
      account: await loadApplicantAccount(who.userId),
      source: "app",
      locale,
      key: input.key,
      file: input.file,
      expiresOn: input.expiresOn,
    });
    return presentApplicationDocument(document, documentLabels(form, await deliveryCopy(locale)));
  },
});

export const riderApplicationSubmitRoute = defineRoute({
  id: "application.submit",
  method: "POST",
  path: "/application/submit",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:application:submit", preset: "moderate" },
  demo: "block-mutations",
  idempotency: "required",
  reasons,
  output: ApplicationState,
  handler: async ({ session, locale }) => {
    const who = await requireRiderApplicant(session);
    await submitApplication({ account: await loadApplicantAccount(who.userId), locale });
    return stateOf(who.userId, locale);
  },
});

export const riderApplicationWithdrawRoute = defineRoute({
  id: "application.withdraw",
  method: "POST",
  path: "/application/withdraw",
  auth: "user",
  cache: { kind: "private" },
  rateLimit: { bucket: "rider:application:withdraw", preset: "moderate" },
  demo: "block-mutations",
  idempotency: "required",
  reasons,
  output: ApplicationState,
  handler: async ({ session, locale }) => {
    const who = await requireRiderApplicant(session);
    await withdrawApplication({ account: await loadApplicantAccount(who.userId) });
    return stateOf(who.userId, locale);
  },
});
