"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useHydrated } from "@/hooks/use-client-value";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getAnalyticsConsent,
  getMarketingConsent,
  setStoredAnalyticsConsent,
} from "@/lib/analytics/events";
import { clearTrackerCookies, reloadPage } from "@/lib/consent/tracker-cookies";
import {
  claimPendingClick,
  dropPendingClick,
  takePendingClickFromUrl,
} from "@/lib/affiliate/pending-click";
import {
  CONSENT_COOKIE_MAX_AGE_SECONDS,
  CONSENT_COOKIE_NAME,
  CONSENT_SCOPE_COOKIE_NAME,
  parseConsentCookie,
  serializeConsentCookie,
  type ConsentChoice,
} from "@/lib/consent/cookie";

/** The footer's "Cookie settings" link dispatches this to reopen the banner — even for a visitor consent never applied to; see store-footer.tsx. */
export const OPEN_COOKIE_SETTINGS_EVENT = "storify:open-cookie-settings";

function readCookie(name: string): string | undefined {
  const match = document.cookie.match(
    new RegExp(`(?:^|;\\s*)${name}=([^;]*)`),
  );
  return match ? decodeURIComponent(match[1]) : undefined;
}

function writeConsentCookie(choice: ConsentChoice) {
  document.cookie = `${CONSENT_COOKIE_NAME}=${serializeConsentCookie(choice)}; Max-Age=${CONSENT_COOKIE_MAX_AGE_SECONDS}; Path=/; SameSite=Lax`;
}

export function CookieConsentBanner() {
  const t = useTranslations("consent");
  const hydrated = useHydrated();

  // Nothing renders until hydrated — the cached markup can't know a
  // visitor's region or their past choice, so the safe first render is "not
  // shown yet" for everyone, corrected the moment the client can actually
  // read the two cookies below.
  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [choice, setChoice] = useState<ConsentChoice | null>(null);
  const [draft, setDraft] = useState<ConsentChoice>({ analytics: false, marketing: false });

  useEffect(() => {
    if (!hydrated) return;
    takePendingClickFromUrl();
    const applies = readCookie(CONSENT_SCOPE_COOKIE_NAME) === "1";
    const existing = parseConsentCookie(readCookie(CONSENT_COOKIE_NAME));
    setChoice(existing);
    setOpen(applies && !existing);
  }, [hydrated]);

  useEffect(() => {
    const reopen = () => {
      setDraft(choice ?? { analytics: false, marketing: false });
      setOpen(true);
    };
    window.addEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen);
    return () => window.removeEventListener(OPEN_COOKIE_SETTINGS_EVENT, reopen);
  }, [choice]);

  const apply = async (next: ConsentChoice) => {
    // What was running a moment ago: a past choice, or — for a visitor who
    // never chose — the scope default, which is "granted" out of scope.
    const before = {
      analytics: getAnalyticsConsent() === "granted",
      marketing: getMarketingConsent() === "granted",
    };
    writeConsentCookie(next);
    setStoredAnalyticsConsent(next.analytics);
    setChoice(next);
    setOpen(false);
    setSettingsOpen(false);

    // The claim reads the cookie just written, so it goes after it — and
    // before any reload below, which would forget the click.
    if (next.marketing) await claimPendingClick();
    else dropPendingClick();

    const withdrawn = {
      analytics: before.analytics && !next.analytics,
      marketing: before.marketing && !next.marketing,
    };
    if (withdrawn.analytics || withdrawn.marketing) {
      clearTrackerCookies(withdrawn);
      reloadPage();
    }
  };

  if (!hydrated || !open) return null;

  // Always the bottom, checkout included: the place-order button there is
  // inline (not fixed), and focused checkout hides the floating chrome, so
  // nothing fixed to the bottom is left to cover. Pinning it to the top on
  // checkout sat it over the store header.
  return (
    <>
      <div
        role="region"
        aria-label={t("settingsTitle")}
        // Above the bottom nav, the assistant FAB and ScrollToTop (all
        // z-50 or under) — a transient consent choice wins the corner
        // while it's open.
        className="fixed inset-x-0 bottom-0 z-[60] border-t border-border bg-background pb-[env(safe-area-inset-bottom)] shadow-lg"
      >
        <div className="mx-auto flex max-w-5xl flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">{t("message")}</p>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setDraft(choice ?? { analytics: false, marketing: false });
                setSettingsOpen(true);
              }}
            >
              {t("settings")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => apply({ analytics: false, marketing: false })}
            >
              {t("rejectNonEssential")}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => apply({ analytics: true, marketing: true })}
            >
              {t("acceptAll")}
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("settingsTitle")}</DialogTitle>
            <DialogDescription>{t("settingsDescription")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium">{t("analyticsLabel")}</p>
                <p className="text-sm text-muted-foreground">{t("analyticsHint")}</p>
              </div>
              <Switch
                checked={draft.analytics}
                onCheckedChange={(value) => setDraft((prev) => ({ ...prev, analytics: value }))}
                aria-label={t("analyticsLabel")}
              />
            </div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium">{t("marketingLabel")}</p>
                <p className="text-sm text-muted-foreground">{t("marketingHint")}</p>
              </div>
              <Switch
                checked={draft.marketing}
                onCheckedChange={(value) => setDraft((prev) => ({ ...prev, marketing: value }))}
                aria-label={t("marketingLabel")}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSettingsOpen(false)}>
              {t("cancel")}
            </Button>
            <Button type="button" onClick={() => apply(draft)}>
              {t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
