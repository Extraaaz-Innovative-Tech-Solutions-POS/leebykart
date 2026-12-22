import { setRequestLocale } from "next-intl/server";
import { requireSignedIn } from "@/lib/extraaaz/portal-guard";
import { JoinNetwork } from "@/components/extraaaz/join-network";

export const metadata = { title: "Accept invitation", robots: { index: false } };

export default async function JoinNetworkPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { locale } = await params;
  const { token } = await searchParams;
  setRequestLocale(locale);
  const session = await requireSignedIn(
    locale,
    `/network/join${token ? `?token=${encodeURIComponent(token)}` : ""}`,
  );
  return (
    <main className="mx-auto w-full max-w-lg p-6 md:p-10">
      <JoinNetwork token={token ?? ""} email={session.user.email} />
    </main>
  );
}
