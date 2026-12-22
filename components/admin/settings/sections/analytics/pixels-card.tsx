"use client";

import type { ComponentType } from "react";
import { useTranslations } from "next-intl";
import { BarChart3, Code2, Tags } from "lucide-react";

import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FacebookGlyph, TikTokGlyph } from "@/components/ui/brand-glyphs";
import { EnvSourceHint } from "@/components/admin/settings/fields/env-source-hint";
import type { Settings } from "@/components/admin/settings/types";
import { cn } from "@/lib/utils";
import { PIXEL_IDS, PixelSetupGuide, type PixelId } from "./analytics-setup-guides";

type PixelField =
  | "googleAnalyticsId"
  | "googleTagManagerId"
  | "facebookPixelId"
  | "tiktokPixelId";

/** Each tag: the setting it fills, how its ID looks, and its mark. */
const PIXELS: Record<
  PixelId,
  {
    field: PixelField;
    placeholder: string;
    icon: ComponentType<{ className?: string }>;
    tile: string;
  }
> = {
  ga: {
    field: "googleAnalyticsId",
    placeholder: "G-XXXXXXXXXX",
    icon: BarChart3,
    tile: "bg-orange-500/10 text-orange-700 dark:text-orange-400",
  },
  gtm: {
    field: "googleTagManagerId",
    placeholder: "GTM-XXXXXXX",
    icon: Code2,
    tile: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  },
  meta: {
    field: "facebookPixelId",
    placeholder: "123456789012345",
    icon: FacebookGlyph,
    tile: "border bg-background text-[#1877F2]",
  },
  tiktok: {
    field: "tiktokPixelId",
    placeholder: "C1234567890ABCDEFGHI",
    icon: TikTokGlyph,
    tile: "bg-foreground text-background",
  },
};

/**
 * Google, Meta and TikTok tags, one row each. A note shows only when an ID
 * will not do what the admin expects: a Universal Analytics ID (dead since
 * 2023), GA4 next to a Tag Manager container that may already send GA4
 * (every page view counted twice), a Meta ID that is not digits.
 */
export function PixelsCard(props: {
  settings: Settings;
  updateNestedField: (path: string, value: unknown) => void;
}) {
  const t = useTranslations("admin.settings.analytics.pixels");
  const { settings, updateNestedField } = props;
  const analytics = settings.analytics ?? {};
  const env = settings._meta?.envSources?.analytics;

  const value = (id: PixelId) => (analytics[PIXELS[id].field] ?? "").trim();
  const ga = value("ga");
  const gaIsUniversal = /^UA-/i.test(ga);
  const notes: Partial<Record<PixelId, string>> = {
    ga: gaIsUniversal ? t("gaUniversal") : undefined,
    gtm: ga && !gaIsUniversal && value("gtm") ? t("bothGoogle") : undefined,
    meta: value("meta") && !/^\d+$/.test(value("meta")) ? t("metaDigits") : undefined,
  };
  const added = PIXEL_IDS.filter(
    (id) => value(id) || env?.[PIXELS[id].field],
  ).length;

  return (
    <Card>
      <CardHeader className="border-b">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Tags aria-hidden className="size-5" />
          </span>
          <div className="min-w-0 space-y-1.5">
            <CardTitle>{t("title")}</CardTitle>
            <CardDescription>{t("description")}</CardDescription>
          </div>
        </div>
        {/* A narrow card keeps the room for the title; the rows show what is filled. */}
        <CardAction className="hidden @md/card-header:block">
          <span className="text-sm whitespace-nowrap text-muted-foreground">
            {t("added", { count: added, total: PIXEL_IDS.length })}
          </span>
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="@container divide-y">
          {PIXEL_IDS.map((id) => {
            const pixel = PIXELS[id];
            const Icon = pixel.icon;
            const inputId = pixel.field;
            const note = notes[id];
            return (
              <div
                key={id}
                className="flex flex-col gap-3 py-4 first:pt-0 @xl:flex-row @xl:items-start @xl:gap-6"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-lg",
                      pixel.tile,
                    )}
                  >
                    <Icon aria-hidden className="size-[18px]" />
                  </span>
                  <span className="min-w-0 space-y-0.5">
                    <label htmlFor={inputId} className="block text-sm font-medium">
                      {t(`${id}.label`)}
                    </label>
                    <span className="block text-xs text-muted-foreground">
                      {t(`${id}.hint`)}
                    </span>
                  </span>
                </div>
                <div className="w-full space-y-1.5 @xl:w-80 @xl:shrink-0">
                  <Input
                    id={inputId}
                    className="font-mono text-[13px]"
                    value={analytics[pixel.field] ?? ""}
                    onChange={(event) =>
                      updateNestedField(`analytics.${pixel.field}`, event.target.value)
                    }
                    onBlur={() => {
                      const typed = analytics[pixel.field] ?? "";
                      if (typed.trim() !== typed) {
                        updateNestedField(`analytics.${pixel.field}`, typed.trim());
                      }
                    }}
                    placeholder={pixel.placeholder}
                    aria-invalid={id !== "gtm" && Boolean(note)}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  {note ? (
                    <p className="text-xs leading-relaxed text-amber-700 dark:text-amber-400">
                      {note}
                    </p>
                  ) : null}
                  <EnvSourceHint show={Boolean(env?.[pixel.field])} />
                </div>
              </div>
            );
          })}
        </div>

        <PixelSetupGuide defaultOpen={added === 0} />
      </CardContent>
    </Card>
  );
}
