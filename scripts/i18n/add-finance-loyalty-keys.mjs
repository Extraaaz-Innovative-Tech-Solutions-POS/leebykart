import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the finance overview's line for loyalty points owed to shoppers and
 * the two new ledger accounts' names (`finance.overview.*`, `finance.account.*`).
 *
 * The finance screens are translated into English and Bengali only (the other
 * languages read the English fallback), so these two are all there is to add.
 * Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n" shape as the
 * other add-*-keys scripts, so each file's diff is just the new keys.
 * Run once: `node scripts/i18n/add-finance-loyalty-keys.mjs`.
 */

const T = {
  en: {
    "finance.overview.loyaltyPoints": "Loyalty points held by shoppers",
    "finance.overview.loyaltyPointsHint": "Earned and not spent yet, at what a point is worth today",
    "finance.account.loyalty_points_payable": "Loyalty points held by shoppers",
    "finance.account.opening_loyalty_equity": "Opening loyalty points equity",
  },
  bn: {
    "finance.overview.loyaltyPoints": "গ্রাহকদের কাছে থাকা লয়্যালটি পয়েন্ট",
    "finance.overview.loyaltyPointsHint": "অর্জিত কিন্তু এখনো খরচ হয়নি, পয়েন্টের আজকের মূল্যে",
    "finance.account.loyalty_points_payable": "গ্রাহকদের কাছে থাকা লয়্যালটি পয়েন্ট",
    "finance.account.opening_loyalty_equity": "শুরুর লয়্যালটি পয়েন্টের মূলধন",
  },
};

for (const locale of Object.keys(T)) {
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  for (const [key, value] of Object.entries(T[locale])) {
    if (messageContract(T.en[key]) !== messageContract(value)) {
      throw new Error(`${locale} ${key} changes the message's arguments: ${value}`);
    }
    setMessage(document, key, value);
  }
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
