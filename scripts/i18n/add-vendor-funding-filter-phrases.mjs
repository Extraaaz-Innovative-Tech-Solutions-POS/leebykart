import { readFile, writeFile } from "node:fs/promises";
import { setMessage } from "./messages.mjs";

/**
 * One-off: the three admin phrases of the Vendors page's "Loyalty points"
 * filter (`admin.phrases.*`, keyed the way `useAdminPhrase` keys them). The
 * admin phrase dictionary is kept in English and Bengali, the two the inline
 * `tr(en, bn)` calls are written in; other locales read the English text.
 * Run once: `node scripts/i18n/add-vendor-funding-filter-phrases.mjs`.
 */

const PHRASES = {
  loyalty_points: { en: "Loyalty points", bn: "লয়্যালটি পয়েন্ট" },
  funds_points: { en: "Funds points", bn: "পয়েন্টের খরচ বহন করে" },
  store_pays: { en: "Store pays", bn: "স্টোর বহন করে" },
};

for (const locale of ["en", "bn"]) {
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  for (const [key, text] of Object.entries(PHRASES)) setMessage(document, `admin.phrases.${key}`, text[locale]);
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
