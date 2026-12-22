import { readFile, writeFile } from "node:fs/promises";
import { setMessage } from "./messages.mjs";

/**
 * One-off: the Affiliates sidebar group now nests a "Payouts" child (the
 * affiliate payouts route) alongside Finance's own "Payouts" child, so the
 * two look identical when both groups are expanded. Adds
 * `admin.sidebar.affiliatePayouts` to disambiguate it, to all 18 locale
 * files at once, the same JSON.parse -> mutate -> JSON.stringify(data, null,
 * 2) + "\n" shape `scripts/i18n/complete-locales.mjs` already uses. Run
 * once: `node scripts/i18n/add-affiliate-payouts-sidebar-key.mjs`. Not
 * registered anywhere - it has nothing left to do once it has run.
 */

const T = {
  en: "Affiliate payouts",
  bn: "অ্যাফিলিয়েট পেআউট",
  ar: "دفعات المسوّقين بالعمولة",
  es: "Pagos a afiliados",
  fr: "Paiements affiliés",
  de: "Affiliate-Auszahlungen",
  tr: "İştirak Ödemeleri",
  hi: "एफिलिएट पेआउट",
  nl: "Affiliate-uitbetalingen",
  zh: "联盟付款",
  ja: "アフィリエイト支払い",
  zu: "Izinkokhelo zamaphathina",
  xh: "Iintlawulo zamarhwebeshane",
  af: "Affiliate-uitbetalings",
  sw: "Malipo ya Washirika",
  ha: "Biyan kuɗin Mashirya",
  yo: "Ìsanwó Afẹnukò",
  ig: "Ịkwụ ụgwọ ndị mgbasa ozi",
};

for (const [locale, value] of Object.entries(T)) {
  const path = `locales/${locale}.json`;
  const data = JSON.parse(await readFile(path, "utf8"));
  setMessage(data, "admin.sidebar.affiliatePayouts", value);
  await writeFile(path, JSON.stringify(data, null, 2) + "\n");
}

console.log(`Added admin.sidebar.affiliatePayouts to ${Object.keys(T).length} locales.`);
