import { readFile, writeFile } from "node:fs/promises";
import { setMessage } from "./messages.mjs";

/**
 * One-off: the statement's name for loyalty points a refund gave back to a seller
 * who funds them (`finance.statement.kind.loyalty_funding_returned`). The movement
 * and the one that took the share off are the same kind (`loyalty_funding`); a
 * positive one read as "Loyalty points funded +$24.00", so it is named by its
 * direction. The finance screens are translated into English and Bengali only.
 * Run once: `node scripts/i18n/add-statement-loyalty-returned-key.mjs`.
 */

const KEY = "finance.statement.kind.loyalty_funding_returned";
const T = {
  en: "Loyalty points given back",
  bn: "ফেরত পাওয়া লয়্যালটি পয়েন্ট",
};

for (const [locale, text] of Object.entries(T)) {
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  setMessage(document, KEY, text);
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
