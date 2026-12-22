import { readFile, writeFile } from "node:fs/promises";
import OpenAI from "openai";
import { flattenMessages, setMessage, messageContract } from "./messages.mjs";

/**
 * Translates the per-gateway "setup guide" accordion added to Admin ->
 * Settings -> Payments (admin.settings.payment.<gateway>.guide.*, one of
 * stripe/paypal/razorpay/paystack/pesapal/iotec/orangeMoney/mtnMomo/
 * sslcommerz/bkash) into every non-English locale. Scoped to just these new
 * keys — NOT scripts/i18n/complete-locales.mjs, which repairs the whole
 * project's backlog and would touch thousands of unrelated lines.
 *
 * Run: `node --env-file=.env.local scripts/i18n/add-payment-guide-keys.mjs`
 */

const languages = {
  bn: "Bengali", ar: "Arabic", es: "Spanish", fr: "French", de: "German",
  tr: "Turkish", hi: "Hindi", nl: "Dutch", zh: "Simplified Chinese",
  ja: "Japanese", zu: "Zulu", xh: "Xhosa", af: "Afrikaans", sw: "Swahili",
  ha: "Hausa", yo: "Yoruba", ig: "Igbo",
};

const KEY_PATTERN =
  /^admin\.settings\.payment\.(stripe|paypal|razorpay|paystack|pesapal|iotec|orangeMoney|mtnMomo|sslcommerz|bkash)\.guide\./;

const client = new OpenAI({ maxRetries: 2, timeout: 180000 });
const model = process.env.I18N_TRANSLATION_MODEL || "gpt-4.1-mini";

const englishDocument = JSON.parse(await readFile("locales/en.json", "utf8"));
const englishFlat = flattenMessages(englishDocument);
const keys = Object.keys(englishFlat).filter((key) => KEY_PATTERN.test(key));
if (keys.length === 0) throw new Error("No admin.settings.payment.*.guide.* keys found in locales/en.json");
console.log(`Translating ${keys.length} keys into ${Object.keys(languages).length} locales`);

for (const [locale, language] of Object.entries(languages)) {
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  const schema = {
    type: "object",
    properties: Object.fromEntries(keys.map((_, index) => [String(index), { type: "string" }])),
    required: keys.map((_, index) => String(index)),
    additionalProperties: false,
  };
  const input = Object.fromEntries(
    keys.map((key, index) => [String(index), { context: key, text: englishFlat[key] }]),
  );
  let translations = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await client.responses.create({
        model,
        store: false,
        temperature: 0.2,
        max_output_tokens: 8000,
        instructions: `You are a professional e-commerce software localizer. Translate every input text from English to ${language} (${locale}). Context is the message key in Storify, a multi-vendor commerce platform; these are step-by-step setup instructions inside an admin settings accordion for configuring a payment gateway's API credentials. Return natural, accurate, concise UI language appropriate for store administrators. Translate whole sentences; never leave English descriptions untranslated. Keep proper names (Stripe, PayPal, Razorpay, Paystack, Pesapal, ioTec Pay, Orange Money, MTN, bKash, SSLCommerz), brand/product names, dashboard menu paths, file paths like docs/XXX.md, URLs and code-like placeholders (e.g. mtnuganda) unchanged. Preserve ALL ICU syntax exactly: argument names inside braces, rich text tag names such as <code>. Return only the translations using the numeric keys in the schema.`,
        input: JSON.stringify(input),
        text: { format: { type: "json_schema", name: "translations", strict: true, schema } },
      });
      if (response.status !== "completed") throw new Error(`Incomplete response: ${response.status}`);
      const parsed = JSON.parse(response.output_text);
      const ok = keys.every((key, index) => {
        const value = parsed[String(index)];
        return typeof value === "string" && value.trim().length > 0 &&
          messageContract(englishFlat[key]) === messageContract(value);
      });
      if (!ok) throw new Error("Translation failed validation (empty or ICU/tag mismatch)");
      translations = parsed;
      break;
    } catch (error) {
      console.error(`${locale} attempt ${attempt + 1} failed: ${error.message}`);
    }
  }
  if (!translations) throw new Error(`${locale}: translation failed after 3 attempts`);
  keys.forEach((key, index) => setMessage(document, key, translations[String(index)]));
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
