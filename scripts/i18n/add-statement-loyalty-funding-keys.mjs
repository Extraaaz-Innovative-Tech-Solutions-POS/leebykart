import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the vendor statement's name for the loyalty points a seller funds
 * (`finance.statement.kind.loyalty_funding`). The finance screens are translated
 * into English and Bengali only, so these two are all there is to add.
 * Run once: `node scripts/i18n/add-statement-loyalty-funding-keys.mjs`.
 */

const KEY = "finance.statement.kind.loyalty_funding";
const T = {
  en: "Loyalty points funded",
  bn: "অর্থায়ন করা লয়্যালটি পয়েন্ট",
};

for (const [locale, value] of Object.entries(T)) {
  if (messageContract(T.en) !== messageContract(value)) throw new Error(`${locale} changes the message's arguments`);
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  setMessage(document, KEY, value);
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
