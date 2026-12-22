/**
 * Whether a `/r/{code}` visit is a crawler or a link-preview fetcher rather
 * than a person who clicked.
 *
 * It matters here specifically because a bot "visiting" an affiliate link —
 * a chat app unfurling a shared URL, a search engine indexing it, an
 * uptime check walking every link on a page — must not mint a cookie or
 * count toward an affiliate's numbers. The click row is still written
 * (`isBot: true`), so a spike of them is visible, just never attributed.
 *
 * Pure string matching, no network calls: User-Agent sniffing is a
 * best-effort signal, not a security boundary, and the humans who want to
 * cheat it can already rotate their own browser's string. What this gates
 * is noise, not fraud.
 */

const BOT_USER_AGENT_PATTERNS: RegExp[] = [
  // Link previewers and chat-app unfurlers — the ones the spec names.
  /facebookexternalhit/i,
  /facebookcatalog/i,
  /whatsapp/i,
  /slackbot/i,
  /telegrambot/i,
  /discordbot/i,
  /twitterbot/i,
  /linkedinbot/i,
  /pinterest(?:bot)?/i,
  /skypeuripreview/i,
  /redditbot/i,
  /embedly/i,
  /quora link preview/i,
  /outbrain/i,
  /vkshare/i,
  /w3c_validator/i,
  // Search and SEO crawlers.
  /googlebot/i,
  /google-inspectiontool/i,
  /bingbot/i,
  /bingpreview/i,
  /yandex(?:bot)?/i,
  /baiduspider/i,
  /duckduckbot/i,
  /applebot/i,
  /ahrefsbot/i,
  /semrushbot/i,
  /mj12bot/i,
  /petalbot/i,
  // Generic markers and scripted HTTP clients — a browser never sends these.
  /\bbot\b/i,
  /crawler/i,
  /spider/i,
  /headlesschrome/i,
  /phantomjs/i,
  /curl\//i,
  /wget\//i,
  /python-requests/i,
  /go-http-client/i,
  /java\/\d/i,
  /libwww-perl/i,
  /httpclient/i,
  /postmanruntime/i,
];

/**
 * A missing User-Agent is treated as a bot: every real browser sends one, so
 * its absence is itself the signal — a script that forgot to set one, not a
 * shopper.
 */
export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  const value = (userAgent ?? "").trim();
  if (!value) return true;
  return BOT_USER_AGENT_PATTERNS.some((pattern) => pattern.test(value));
}
