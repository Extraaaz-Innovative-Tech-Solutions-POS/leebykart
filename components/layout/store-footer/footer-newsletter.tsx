"use client";

import { useState, type CSSProperties, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "@/components/language/link";
import { Button } from "@/components/ui/button";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { apiClient, describeApiError } from "@/lib/api/client";
import {
  parseFooterNoteLinks,
  type FooterNewsletterItem,
} from "@/lib/site-config/footer-layout";

/**
 * The footer's newsletter block: a title, the email form and the merchant's
 * small print. A sent address goes through /api/marketing/subscribe, the
 * double opt-in the campaign banners run, so the thank-you asks the shopper
 * to confirm from their inbox. The honeypot (`website`) is a field a person
 * never sees; the server treats a filled one as a script.
 */
export function FooterNewsletter({
  item,
  resolveHref,
  headingStyle,
  mutedStyle,
  style,
}: {
  item: FooterNewsletterItem;
  resolveHref: (raw: string) => string;
  headingStyle?: CSSProperties;
  mutedStyle?: CSSProperties;
  style?: CSSProperties;
}) {
  const t = useTranslations();
  const say = useFallbackTranslator(t);
  const locale = useLocale();
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (status === "sending") return;
    // `noValidate` keeps the browser's own bubble off so the message below
    // can be translated; the obvious check is done here instead, since every
    // request counts against a small per-visitor allowance.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(say("store.campaignBanner.invalidEmail", "Enter a valid email address"));
      return;
    }
    setStatus("sending");
    setError("");
    try {
      await apiClient.post("/api/marketing/subscribe", {
        email: email.trim(),
        website,
        locale,
      });
      setStatus("done");
    } catch (err) {
      setError(
        describeApiError(
          err,
          say(
            "store.campaignBanner.signupFailed",
            "We could not sign you up. Please try again.",
          ),
        ),
      );
      setStatus("idle");
    }
  }

  const note = item.note.trim();

  return (
    <div className="flex w-full max-w-md flex-col gap-4" style={style}>
      {item.title ? (
        <p
          className="text-lg font-medium leading-tight md:text-xl"
          style={headingStyle}
        >
          {item.title}
        </p>
      ) : null}

      {status === "done" ? (
        <p className="text-sm" role="status" style={mutedStyle}>
          {say(
            "store.campaignBanner.successText",
            "Check your inbox to confirm your subscription.",
          )}
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-2" noValidate>
          <div className="flex gap-2">
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                // The message was about the last attempt, not this text.
                if (error) setError("");
              }}
              placeholder={
                item.placeholder ||
                say("footer.emailPlaceholder", "Enter your email")
              }
              aria-label={say("store.campaignBanner.emailLabel", "Email address")}
              className="h-9 min-w-0 flex-1 rounded-[6px] border border-current/40 bg-transparent px-3 text-sm outline-none placeholder:opacity-60 focus-visible:border-current"
            />
            {/* Height rides inline: the store theme's [data-slot="button"]
                height token outranks an h-* class, and the button must stand
                as tall as the field beside it. */}
            <Button
              type="submit"
              disabled={status === "sending"}
              className="h-9 shrink-0 rounded-[6px] px-5"
              style={{ height: "2.25rem" }}
            >
              {status === "sending" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                item.buttonLabel || say("footer.subscribe", "Subscribe")
              )}
            </Button>
          </div>
          {/* Honeypot: off-screen, out of the tab order, unlabelled for assistive tech. */}
          <input
            type="text"
            name="website"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="absolute -left-[9999px] h-0 w-0 opacity-0"
          />
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      )}

      {note ? (
        <p className="text-xs leading-relaxed" style={mutedStyle}>
          {parseFooterNoteLinks(note).map((segment, index) =>
            segment.kind === "link" ? (
              <Link
                key={index}
                href={resolveHref(segment.url)}
                prefetch={false}
                className="underline underline-offset-2 transition-colors hover:text-store-link"
              >
                {segment.text}
              </Link>
            ) : (
              <span key={index}>{segment.text}</span>
            ),
          )}
        </p>
      ) : null}
    </div>
  );
}
