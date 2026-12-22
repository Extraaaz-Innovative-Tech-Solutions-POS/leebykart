import "server-only";

import { getTranslations } from "next-intl/server";
import { getLocaleDirection, type Locale } from "@/config/i18n.config";
import { appBaseUrl } from "@/lib/app-url";
import { emailBrand } from "@/lib/email/brand-colors";
import { getAppName } from "@/lib/email/email";
import { absoluteAssetUrl } from "@/lib/email/email-templates";
import { escapeHtml } from "@/lib/email/escape-html";
import { localeHref } from "@/lib/i18n/locale-routing";
import type { ISettingsData } from "@/models/settings.model";

const SUMMARY_LENGTH = 200;
const INK = "#212B36";
const MUTED = "#637381";
const FONT =
  "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

/** The excerpt, or else the body with its HTML stripped, cut at about 200 characters. */
function postSummary(post: { excerpt?: string; content?: string }): string {
  const excerpt = post.excerpt?.trim();
  const text =
    excerpt ||
    (post.content ?? "")
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#0?39;/g, "'")
      .replace(/&amp;/gi, "&")
      .replace(/\s+/g, " ")
      .trim();
  if (text.length <= SUMMARY_LENGTH) return text;
  const cut = text.slice(0, SUMMARY_LENGTH);
  const lastSpace = cut.lastIndexOf(" ");
  return `${lastSpace > 0 ? cut.slice(0, lastSpace) : cut}…`;
}

/** The store's colour, faint enough for a chip behind text. */
function tintOf(hex: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return "#F4F6F8";
  const value = parseInt(match[1], 16);
  const mix = (channel: number) =>
    Math.round(channel * 0.1 + 255 * 0.9)
      .toString(16)
      .padStart(2, "0");
  return `#${mix(value >> 16)}${mix((value >> 8) & 255)}${mix(value & 255)}`;
}

/** Gmail and Outlook do not show an SVG, and the logo must not be a broken image. */
function emailSafeLogo(url?: string): string | undefined {
  const src = absoluteAssetUrl(url);
  return src && !/\.svg(\?|#|$)/i.test(src) ? src : undefined;
}

/** The address a mailbox provider POSTs to from its own unsubscribe button. */
export function blogOneClickUnsubscribeUrl(token: string): string {
  return `${appBaseUrl()}/api/marketing/unsubscribe/one-click?token=${encodeURIComponent(token)}`;
}

/**
 * One new post, for one subscriber, in their language: the cover image, what it
 * is and how long it takes, the title, the hook and one button.
 *
 * Tables and inline styles, because that is what every mail client reads. The
 * hover in `<style>` is a nicety some clients drop, and nothing depends on it.
 * Each part a post may lack (image, category, read time, author) leaves no gap.
 */
export async function blogPostEmail(params: {
  post: {
    title: string;
    slug: string;
    excerpt?: string;
    content?: string;
    featuredImage?: { url?: string; alt?: string };
    authorName?: string;
    publishedAt?: Date | string | null;
    readingTime?: number;
  };
  categoryName?: string;
  token: string;
  locale: string;
  settings: ISettingsData;
}): Promise<{ subject: string; html: string; text: string }> {
  const { post, categoryName, token, locale, settings } = params;
  const t = await getTranslations({
    locale,
    namespace: "store.blogSubscribe.postEmail",
  });
  const storeName = settings.general?.storeName || getAppName();
  const storeAddress = settings.general?.storeAddress?.trim();
  const brand = emailBrand(settings);
  const tint = tintOf(brand.fill);
  const dir = getLocaleDirection(locale as Locale);
  const summary = postSummary(post);
  const articleUrl = `${appBaseUrl()}${await localeHref(
    locale,
    `/blog/${encodeURIComponent(post.slug)}`,
  )}`;
  const unsubscribeUrl = `${appBaseUrl()}${await localeHref(
    locale,
    `/unsubscribe/${encodeURIComponent(token)}`,
  )}`;
  const why = t("why", { store: storeName });
  const button = t("readArticle");
  const unsubscribe = t("unsubscribe");
  const href = escapeHtml(articleUrl);
  const logo = emailSafeLogo(settings.general?.logoUrl);
  const image = absoluteAssetUrl(post.featuredImage?.url);
  const readTime = post.readingTime ? t("readTime", { count: post.readingTime }) : "";
  const author = post.authorName?.trim();
  const published = post.publishedAt
    ? new Intl.DateTimeFormat(locale, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(new Date(post.publishedAt))
    : "";

  const metaHtml =
    categoryName || readTime
      ? `<p style="margin: 0 0 16px; font-size: 13px; line-height: 26px; color: ${MUTED};">${
          categoryName
            ? `<span style="display: inline-block; padding: 0 10px; background-color: ${tint}; color: ${brand.link}; font-weight: 600; border-radius: 999px;">${escapeHtml(categoryName)}</span>${readTime ? "&nbsp;&nbsp;" : ""}`
            : ""
        }${escapeHtml(readTime)}</p>`
      : "";

  const authorHtml = author
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top: 24px;">
        <tr>
          <td width="40" height="40" align="center" valign="middle" style="width: 40px; height: 40px; background-color: ${tint}; color: ${brand.link}; border-radius: 50%; font-size: 15px; font-weight: 700;">${escapeHtml(author.slice(0, 1).toUpperCase())}</td>
          <td style="padding-inline-start: 12px; font-size: 14px; line-height: 1.4;">
            <div style="font-weight: 600; color: ${INK};">${escapeHtml(author)}</div>
            ${published ? `<div style="color: ${MUTED};">${escapeHtml(published)}</div>` : ""}
          </td>
        </tr>
      </table>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="${escapeHtml(locale)}" dir="${dir}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <style>
    .cta:hover { opacity: 0.9; }
    .title:hover { color: ${brand.link} !important; }
    @media (max-width: 620px) {
      .outer { padding: 20px 12px !important; }
      .body { padding: 22px 20px 24px !important; }
      .heading { font-size: 26px !important; line-height: 1.2 !important; }
      .summary { font-size: 16px !important; margin-bottom: 22px !important; }
    }
  </style>
</head>
<body style="margin: 0; padding: 0; background-color: #F4F6F8; font-family: ${FONT};">
  ${summary ? `<div style="display: none; max-height: 0; overflow: hidden; opacity: 0;">${escapeHtml(summary)}</div>` : ""}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #F4F6F8;">
    <tr>
      <td class="outer" align="center" style="padding: 32px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 600px;">
          <tr>
            <td align="center" style="padding-bottom: 24px;">
              ${
                logo
                  ? `<img src="${escapeHtml(logo)}" alt="${escapeHtml(storeName)}" style="display: block; max-height: 36px; max-width: 180px; height: auto; width: auto;">`
                  : `<span style="font-size: 18px; font-weight: 700; color: ${INK};">${escapeHtml(storeName)}</span>`
              }
            </td>
          </tr>
          <tr>
            <td style="background-color: #FFFFFF; border: 1px solid #E5E8EB; border-radius: 16px;">
              ${
                image
                  ? `<a href="${href}" style="display: block;"><img src="${escapeHtml(image)}" alt="${escapeHtml(post.featuredImage?.alt || post.title)}" width="600" style="display: block; width: 100%; max-width: 100%; height: auto; border-radius: 15px 15px 0 0;"></a>`
                  : ""
              }
              <div class="body" style="padding: 32px 36px 36px;">
                ${metaHtml}
                <h1 class="heading" dir="auto" style="margin: 0 0 14px; font-size: 32px; line-height: 1.18; font-weight: 800; letter-spacing: -0.02em;">
                  <a class="title" href="${href}" style="color: ${INK}; text-decoration: none;">${escapeHtml(post.title)}</a>
                </h1>
                ${summary ? `<p class="summary" dir="auto" style="margin: 0 0 28px; font-size: 17px; line-height: 1.6; color: #454F5B;">${escapeHtml(summary)}</p>` : ""}
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td align="center" bgcolor="${brand.fill}" style="background-color: ${brand.fill}; border-radius: 14px;">
                      <a class="cta" href="${href}" style="display: block; padding: 17px 24px; color: ${brand.ink}; text-decoration: none; font-size: 17px; font-weight: 700; border-radius: 14px;">${escapeHtml(button)} ${dir === "rtl" ? "←" : "→"}</a>
                    </td>
                  </tr>
                </table>
                ${authorHtml}
              </div>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding: 24px 16px 0; font-size: 13px; line-height: 1.6; color: ${MUTED};">
              ${escapeHtml(why)}<br>
              <a href="${escapeHtml(unsubscribeUrl)}" style="color: ${MUTED};">${escapeHtml(unsubscribe)}</a>
              ${storeAddress ? `<div style="margin-top: 8px; font-size: 12px;">${escapeHtml(storeAddress)}</div>` : ""}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    post.title,
    summary,
    `${button}: ${articleUrl}`,
    why,
    `${unsubscribe}: ${unsubscribeUrl}`,
    storeAddress,
  ]
    .filter(Boolean)
    .join("\n\n");

  return { subject: post.title, html, text };
}
