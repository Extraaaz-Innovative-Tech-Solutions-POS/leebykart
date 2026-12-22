import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/auth";
import { buildLoginUrl } from "@/lib/auth/return-path";
import { localeHref } from "@/lib/i18n/locale-routing";

/** The network portal needs a signed-in account; which branch it shows is the API's decision. */
export async function requireSignedIn(locale: string, returnTo: string) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await localeHref(locale, buildLoginUrl(locale, returnTo)));
  return session;
}
