"use client";

import { useContext, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Eye, EyeOff, Loader2, LogIn, MailCheck, ShieldCheck, UserPlus, type LucideIcon } from "lucide-react";
import Link from "@/components/language/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocaleHref, useRouter } from "@/hooks/use-locale-navigation";
import { signIn, signUp } from "@/lib/auth/auth-client";
import { describeAuthError, type AuthErrorPayload, type Translate } from "@/lib/auth/auth-error-message";
import { buildLoginUrl } from "@/lib/auth/return-path";
import { fillWords, type RiderWebWords } from "@/lib/delivery/web-words";
import { RiderAccountContext } from "./rider-account-context";

export interface RiderAccountStepProps {
  locale: string;
  words: RiderWebWords;
  /** The invitation's token, so the way back from an email link opens the same application. */
  inviteToken?: string;
  /** The store asks for a confirmed email: a new account has no session until the link is opened. */
  emailVerificationRequired?: boolean;
}

type Mode = "create" | "signin";
type View = { kind: "form"; mode: Mode } | { kind: "verify"; email: string } | { kind: "twoFactor" };

/** Better Auth's codes for an address that already has an account. */
const EXISTS_CODES = new Set(["USER_ALREADY_EXISTS", "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"]);

/** The step's heading: an icon in the store's colour, the title and what it is for. */
function StepHeader({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body: ReactNode }) {
  return (
    <div className="flex gap-4">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-store-link">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <div className="min-w-0 space-y-1">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">{body}</p>
      </div>
    </div>
  );
}

/**
 * The account step of the rider application (PLAN §9): what a visitor who is not
 * signed in sees in place of the sign-in prompt. They create the account here, or
 * sign in to the one they have, and the application continues on the same page.
 * When the store asks for a confirmed email, the step says so and waits for the link.
 */
export function RiderAccountStep({ locale, words, inviteToken, emailVerificationRequired = false }: RiderAccountStepProps) {
  const t = useTranslations();
  const router = useRouter();
  const localeHref = useLocaleHref();
  const { onSignedIn } = useContext(RiderAccountContext);
  const [view, setView] = useState<View>({ kind: "form", mode: "create" });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exists, setExists] = useState(false);
  const [resent, setResent] = useState<"idle" | "sent" | "failed">("idle");

  const returnTo = `/${locale}/become-a-rider${inviteToken ? `?invite=${encodeURIComponent(inviteToken)}` : ""}`;
  // Where the email's link brings the visitor: back to this page, not the account home.
  const verifiedCallback = () => localeHref(returnTo);
  const wording = (payload: AuthErrorPayload) => describeAuthError(payload, t as unknown as Translate);

  const signedIn = () => {
    // The header and the cached pages learn of the session; the application is read again.
    router.refresh();
    onSignedIn();
  };

  const switchTo = (mode: Mode) => {
    setError(null);
    setExists(false);
    setView({ kind: "form", mode });
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || view.kind !== "form") return;
    setBusy(true);
    setError(null);
    setExists(false);
    const address = email.trim().toLowerCase();
    try {
      if (view.mode === "create") {
        const result = await signUp.email({ name: name.trim(), email: address, password, callbackURL: verifiedCallback() });
        if (result.error) {
          const failure = result.error as unknown as AuthErrorPayload;
          if (EXISTS_CODES.has(String(failure.code))) setExists(true);
          else setError(failure.status === 429 ? wording(failure) : failure.message || words.failed);
          return;
        }
        // No token means Better Auth held the session back until the email is confirmed.
        const token = (result.data as unknown as { token?: string | null } | null)?.token;
        if (emailVerificationRequired || token === null) setView({ kind: "verify", email: address });
        else signedIn();
        return;
      }
      const result = await signIn.email({ email: address, password });
      if (result.error) {
        const failure = result.error as unknown as AuthErrorPayload;
        if (failure.code === "EMAIL_NOT_VERIFIED") setView({ kind: "verify", email: address });
        // The server sends the facts (lockout, attempts left); the sentence is built in the visitor's language.
        else setError(wording(failure));
        return;
      }
      if ((result.data as unknown as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) setView({ kind: "twoFactor" });
      else signedIn();
    } catch {
      setError(words.failed);
    } finally {
      setBusy(false);
    }
  }

  async function resend(address: string) {
    setResent("idle");
    try {
      const response = await fetch("/api/auth/send-verification-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, callbackURL: verifiedCallback() }),
      });
      setResent(response.ok ? "sent" : "failed");
    } catch {
      setResent("failed");
    }
  }

  if (view.kind === "verify") {
    return (
      <div className="space-y-5" aria-live="polite">
        <StepHeader
          icon={MailCheck}
          title={words["account.verifyTitle"]}
          body={fillWords(words["account.verifyBody"], { email: view.email })}
        />
        <div className="flex flex-wrap items-center gap-3 sm:ps-15">
          <Button type="button" variant="outline" onClick={() => void resend(view.email)}>
            {words["account.resend"]}
          </Button>
          {resent === "sent" ? <span className="text-sm text-muted-foreground">{words["account.resent"]}</span> : null}
          {resent === "failed" ? <span className="text-sm text-destructive">{words.failed}</span> : null}
        </div>
      </div>
    );
  }

  if (view.kind === "twoFactor") {
    return (
      <div className="space-y-5">
        <div className="flex gap-4">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-store-link">
            <ShieldCheck aria-hidden="true" className="size-5" />
          </span>
          <p className="pt-1 text-sm text-muted-foreground">{words["account.twoFactor"]}</p>
        </div>
        <Button asChild className="h-11 w-full">
          <Link href={buildLoginUrl(locale, returnTo)}>{words.signIn}</Link>
        </Button>
      </div>
    );
  }

  const creating = view.mode === "create";
  const passwordToggle = showPassword ? t("auth.hidePassword") : t("auth.showPassword");
  return (
    <form className="space-y-5" onSubmit={(event) => void submit(event)}>
      <StepHeader
        icon={creating ? UserPlus : LogIn}
        title={creating ? words["account.title"] : words.signInTitle}
        body={creating ? words["account.body"] : words.signInBody}
      />

      <div className="space-y-4">
        {creating ? (
          <div className="space-y-2">
            <Label htmlFor="rider-account-name">{words["account.name"]}</Label>
            <Input
              id="rider-account-name"
              className="h-11"
              autoComplete="name"
              required
              minLength={2}
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={busy}
            />
          </div>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor="rider-account-email">{words["account.email"]}</Label>
          <Input
            id="rider-account-email"
            className="h-11"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={busy}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="rider-account-password">{words["account.password"]}</Label>
          <div className="relative">
            <Input
              id="rider-account-password"
              className="h-11 pe-11"
              type={showPassword ? "text" : "password"}
              autoComplete={creating ? "new-password" : "current-password"}
              required
              minLength={creating ? 8 : undefined}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
              aria-describedby={creating ? "rider-account-password-hint" : undefined}
            />
            <button
              type="button"
              className="absolute inset-y-0 end-0 flex w-11 items-center justify-center rounded-e-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              onClick={() => setShowPassword((shown) => !shown)}
              aria-label={passwordToggle}
              aria-pressed={showPassword}
              title={passwordToggle}
            >
              {showPassword ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
            </button>
          </div>
          {creating ? (
            <p id="rider-account-password-hint" className="text-xs text-muted-foreground">
              {words["account.passwordHint"]}
            </p>
          ) : null}
        </div>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {exists ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
          {words["account.exists"]}{" "}
          <button type="button" className="font-medium underline underline-offset-4" onClick={() => switchTo("signin")}>
            {words.signIn}
          </button>
        </p>
      ) : null}

      <div className="space-y-3">
        <Button type="submit" size="lg" className="h-11 w-full" disabled={busy}>
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {busy ? words["account.working"] : creating ? words["account.submit"] : words.signIn}
        </Button>
        <p className="text-center">
          <button
            type="button"
            className="rounded-sm text-sm font-medium text-store-link underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
            onClick={() => switchTo(creating ? "signin" : "create")}
            disabled={busy}
          >
            {creating ? words["account.haveOne"] : words["account.createInstead"]}
          </button>
        </p>
      </div>
    </form>
  );
}
