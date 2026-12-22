"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import QRCode from "qrcode";
import { Check, Copy, Loader2, MailCheck, MessageSquareText, Share2 } from "lucide-react";
import { useLocaleHref } from "@/hooks/use-locale-navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  WhatsAppGlyph,
  MessengerGlyph,
} from "@/components/ui/brand-glyphs";
import { useSuspenseResource } from "@/hooks/use-suspense-resource";
import { useClientValue } from "@/hooks/use-client-value";
import { formatCurrency } from "@/lib/intl/money";
import { resolveCurrency } from "@/lib/intl/currencies";
import { buildReferralShareMessage } from "@/lib/referral/share-message";
import { cn } from "@/lib/utils";

interface ReferralFriend {
  label: string;
  status: string;
  reward?: { type?: string; amount?: number; currency?: string } | null;
  createdAt: string;
}

type ReferralData =
  | { eligible: false; reason: string; minDeliveredOrders?: number; email?: string }
  | {
      eligible: true;
      code: string;
      link: string;
      friendPercent: number;
      rewardType: "store_credit" | "points";
      rewardCurrency: string;
      rewardAmount: number;
      rewardPoints: number;
      friends: ReferralFriend[];
      yearlyCap: { limit: number; used: number } | null;
    };

/**
 * The way out of "Verify your email": the link sign-up sends, mailed to the
 * signed-in shopper's own address even where the store does not require
 * verification (`/api/user/referral/verify-email`).
 */
function SendVerificationEmail({ email }: { email: string }) {
  const t = useTranslations("account.refer.verify");
  const locale = useLocale();
  const localeHref = useLocaleHref();
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  const send = async () => {
    setState("sending");
    try {
      const response = await fetch("/api/user/referral/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callbackURL: localeHref(`/${locale}/email-verified`) }),
      });
      setState(response.ok ? "sent" : "failed");
    } catch {
      setState("failed");
    }
  };

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={state === "sending" || state === "sent"}
        onClick={() => void send()}
      >
        {state === "sending" ? <Loader2 className="h-4 w-4 animate-spin" /> : <MailCheck className="h-4 w-4" />}
        {t("send")}
      </Button>
      {state === "sent" ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("sent", { email })}
        </p>
      ) : state === "failed" ? (
        <p role="alert" className="text-sm text-destructive">
          {t("failed")}
        </p>
      ) : null}
    </div>
  );
}

function money(amount: number, currencyCode: string) {
  const currency = resolveCurrency(currencyCode);
  return formatCurrency(amount, currency.code, currency.locale);
}

/**
 * /account/refer — "Give X, get Y", the link, every share channel the spec
 * names, and who the shopper has referred so far. Eligibility and the code
 * itself come from the server (`getOrCreateReferralCode`, minted on this,
 * the account's first visit here); this component only ever displays the
 * answer, never decides it.
 */
export function CustomerRefer({ shareMessageTemplate }: { shareMessageTemplate: string }) {
  const t = useTranslations("account.refer");
  const { data } = useSuspenseResource<ReferralData>("/api/user/referral");
  const canShare = useClientValue(
    () => typeof navigator !== "undefined" && typeof navigator.share === "function",
    false,
  );
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!data?.eligible) return;
    let active = true;
    QRCode.toDataURL(data.link, { margin: 1, width: 240 })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [data]);

  if (!data) return null;

  if (!data.eligible) {
    return (
      <Card>
        <CardContent className="p-6">
          <p className="text-sm text-muted-foreground">
            {t(`ineligible.${data.reason}`, { count: data.minDeliveredOrders ?? 0 })}
          </p>
          {data.reason === "unverified" && data.email ? <SendVerificationEmail email={data.email} /> : null}
        </CardContent>
      </Card>
    );
  }

  const rewardLabel =
    data.rewardType === "points"
      ? data.rewardPoints > 0
        ? t("rewardPoints", { points: data.rewardPoints })
        : null
      : data.rewardAmount > 0
        ? money(data.rewardAmount, data.rewardCurrency)
        : null;

  // No reward set yet: say only what the friend gets, never "get " and a blank.
  const giveGetLine = rewardLabel
    ? t("giveGetLine", { percent: data.friendPercent, reward: rewardLabel })
    : t("giveLine", { percent: data.friendPercent });
  const shareMessage = buildReferralShareMessage({
    template: shareMessageTemplate,
    percent: data.friendPercent,
    link: data.link,
  });

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(data.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Nothing to show beyond leaving the link selectable in the input.
    }
  };

  const shareLinks = [
    {
      key: "whatsapp",
      label: "WhatsApp",
      icon: WhatsAppGlyph,
      href: `https://wa.me/?text=${encodeURIComponent(shareMessage)}`,
    },
    {
      key: "messenger",
      label: "Messenger",
      icon: MessengerGlyph,
      href: `https://www.facebook.com/dialog/send?link=${encodeURIComponent(
        data.link,
      )}&redirect_uri=${encodeURIComponent(data.link)}&app_id=0`,
    },
    {
      key: "sms",
      label: t("sms"),
      icon: MessageSquareText,
      href: `sms:?body=${encodeURIComponent(shareMessage)}`,
    },
  ];

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-4 p-6">
          <p className="text-base font-medium">{giveGetLine}</p>
          <p className="text-sm text-muted-foreground">{t("disclosure")}</p>

          <div className="flex flex-col gap-2 sm:flex-row">
            <Input readOnly value={data.link} className="font-mono text-sm" onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" variant="outline" onClick={() => void copyLink()} className="shrink-0">
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              <span className="ml-2">{copied ? t("copied") : t("copy")}</span>
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {shareLinks.map((share) => (
              <Button key={share.key} asChild variant="outline" size="sm">
                <a href={share.href} target="_blank" rel="noopener noreferrer">
                  <share.icon className="h-4 w-4" />
                  <span className="ml-2">{share.label}</span>
                </a>
              </Button>
            ))}
            {canShare ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void navigator.share({ text: shareMessage, url: data.link }).catch(() => undefined);
                }}
              >
                <Share2 className="h-4 w-4" />
                <span className="ml-2">{t("shareMore")}</span>
              </Button>
            ) : null}
          </div>

          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing Next's loader can optimize.
            <img
              src={qrDataUrl}
              alt={t("qrAlt")}
              width={160}
              height={160}
              className="rounded-md border"
            />
          ) : null}

          {data.yearlyCap ? (
            <p className="text-sm text-amber-600 dark:text-amber-400">
              {t("yearlyCapWarning", {
                used: data.yearlyCap.used,
                limit: data.yearlyCap.limit,
              })}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-6">
          <h2 className="mb-3 text-sm font-semibold">{t("friendsTitle")}</h2>
          {data.friends.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noFriendsYet")}</p>
          ) : (
            <ul className="divide-y">
              {data.friends.map((friend, index) => (
                <li key={index} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="truncate text-sm">{friend.label}</span>
                  <div className="flex items-center gap-2">
                    {friend.status === "rewarded" && friend.reward?.amount ? (
                      <span className="text-sm text-muted-foreground">
                        {friend.reward.type === "points"
                          ? t("rewardPoints", { points: friend.reward.amount })
                          : money(friend.reward.amount, friend.reward.currency || "USD")}
                      </span>
                    ) : null}
                    <Badge
                      variant="outline"
                      className={cn(
                        friend.status === "rewarded" && "border-emerald-500 text-emerald-600",
                        (friend.status === "rejected" || friend.status === "revoked") &&
                          "border-destructive text-destructive",
                      )}
                    >
                      {t(`status.${friend.status}`)}
                    </Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
