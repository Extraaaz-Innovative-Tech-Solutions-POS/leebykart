import { readFile, writeFile } from "node:fs/promises";
import { setMessage } from "./messages.mjs";

/**
 * One-off: the admin Payouts table (Affiliates section) gained a stats strip
 * (drafts / processing / needs attention — the fourth card reuses the
 * existing `admin.affiliatesPage.stats.paidLast30Days` key). Adds the three
 * new ones to all 18 locale files at once, the same JSON.parse -> mutate ->
 * JSON.stringify(data, null, 2) + "\n" shape
 * `scripts/i18n/complete-locales.mjs` already uses.
 *
 * English in every locale on purpose: every other string in
 * `admin.affiliatesPage.*` (the tabs, every stat title and description on
 * the Affiliates/Applications/Referrals cards) is English-only in all 18
 * locale files already - this matches that area's existing convention
 * instead of being the one translated card on an otherwise-English page.
 *
 * Run once: `node scripts/i18n/add-affiliate-payouts-stats-keys.mjs`. Not
 * registered anywhere - it has nothing left to do once it has run.
 */

const KEYS = {
  "affiliate.payouts.admin.stats.drafts.title": "Drafts",
  "affiliate.payouts.admin.stats.drafts.description": "Awaiting review",
  "affiliate.payouts.admin.stats.processing.title": "Processing",
  "affiliate.payouts.admin.stats.processing.description": "Sent to the payment rail",
  "affiliate.payouts.admin.stats.needsAttention.title": "Needs attention",
  "affiliate.payouts.admin.stats.needsAttention.description": "Failed or returned",
};

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig",
  "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

for (const locale of LOCALES) {
  const path = `locales/${locale}.json`;
  const data = JSON.parse(await readFile(path, "utf8"));
  for (const [key, value] of Object.entries(KEYS)) setMessage(data, key, value);
  await writeFile(path, JSON.stringify(data, null, 2) + "\n");
}

console.log(`Added ${Object.keys(KEYS).length} keys to ${LOCALES.length} locales.`);
