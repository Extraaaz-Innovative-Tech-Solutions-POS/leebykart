import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { RiderAccountStep } from "@/components/rider/rider-account-step";
import { RiderApplication } from "@/components/rider/rider-application";
import { RiderHero, RiderLanding } from "@/components/rider/rider-landing";
import { getRiderDoor } from "@/components/rider/rider-door";
import { StoreBreadcrumb } from "@/components/store/store-breadcrumb";
import { getAuthPageSettings } from "@/lib/auth/auth-page-settings";
import { deliveryTemplates } from "@/lib/delivery/copy";
import { loadOnboardingSettings } from "@/lib/delivery/onboarding-settings";
import { fillWords, RIDER_WEB_WORDS, type RiderWebWords } from "@/lib/delivery/web-words";
import { getLocaleRouting } from "@/lib/i18n/locale-routing";
import { getStorefrontSettings } from "@/lib/storefront/storefront-settings";

interface PageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ invite?: string | string[] }>;
}

/** An invitation's token, as the link carries it (`?invite=`): the first, if the link repeats it. */
const inviteOf = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;

async function wordsFor(locale: string): Promise<RiderWebWords> {
  const templates = await deliveryTemplates(
    locale,
    RIDER_WEB_WORDS.map((word) => `web.${word}`),
  );
  return Object.fromEntries(RIDER_WEB_WORDS.map((word) => [word, templates[`web.${word}`]])) as RiderWebWords;
}

/**
 * The website's "Become a rider" page (module spec §3, §19): the form people
 * apply with, and where their application stands. The same application the
 * Rider app fills in (`/api/rider-application`), for a visitor with an account.
 * An invitation's link (`?invite=`) opens it with the invited person's details.
 * Reached by the links in the applicant's emails and texts.
 */
export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const [words, { storeName }] = await Promise.all([wordsFor(locale), getStorefrontSettings()]);
  return {
    title: words.title,
    description: fillWords(words.metaDescription, { store: storeName }),
    // An invitation's link is its holder's own.
    ...(inviteOf(query.invite) ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function BecomeARiderPage({ params, searchParams }: PageProps) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const invite = inviteOf(query.invite);
  const [words, { storeDefault }, { storeName }, onboarding, door, auth] = await Promise.all([
    wordsFor(locale),
    getLocaleRouting(),
    getStorefrontSettings(),
    loadOnboardingSettings(),
    getRiderDoor(),
    getAuthPageSettings(),
  ]);
  // What a visitor who is not signed in is told before they are asked to sign in: the store takes
  // no applications through the website, or none at all.
  const closedToGuests = !onboarding.enabled || (!onboarding.sources.website && !(onboarding.sources.invite && invite));

  // The landing and its words show while the store takes applications through the website.
  const landing = door.open;

  const application = (
    <div className="rounded-2xl border border-border/70 bg-card p-6 shadow-sm md:p-8">
      <RiderApplication
        locale={locale}
        words={words}
        inviteToken={invite}
        closedToGuests={closedToGuests}
        door={door}
        accountStep={
          <RiderAccountStep
            locale={locale}
            words={words}
            inviteToken={invite}
            emailVerificationRequired={auth.emailVerificationRequired}
          />
        }
      />
    </div>
  );

  return (
    <section className="py-8 md:py-12">
      <div className="container mx-auto max-w-6xl px-4">
        <StoreBreadcrumb locale={locale} storeDefault={storeDefault} items={[{ label: words.title }]} />

        {landing ? (
          <div className="space-y-12 md:space-y-16">
            <RiderHero
              words={words}
              title={fillWords(words["landing.title"], { store: storeName })}
              intro={words["landing.intro"]}
            />
            <RiderLanding words={words}>{application}</RiderLanding>
          </div>
        ) : (
          // The website door is shut: an invitation's form, or the notice that none are taken.
          <div className="mx-auto max-w-2xl space-y-6">
            <header className="space-y-3">
              <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">{words.title}</h1>
              <p className="text-muted-foreground">{fillWords(words.intro, { store: storeName })}</p>
            </header>
            {application}
          </div>
        )}
      </div>
    </section>
  );
}
