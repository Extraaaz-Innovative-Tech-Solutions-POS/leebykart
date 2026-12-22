import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the payout line for loyalty points a refund gave back to a seller on
 * sales an earlier payout carried (`vendor.payoutDetail.adjustment.*`, all 18
 * locales), and the finance payout labels, which exist in English and Bengali
 * only like the rest of the finance screens.
 *
 * Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n" shape as the
 * other add-*-keys scripts, so each file's diff is just the new keys.
 * Run once: `node scripts/i18n/add-funding-returned-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

const PAYOUT = "vendor.payoutDetail.adjustment.";

// Per locale, in this order: the payout line and its hint.
const T = {
  en: ["Loyalty points given back", "your share of points a refund put back, on sales you were already paid for"],
  af: ["Lojaliteitspunte teruggegee", "jou deel van punte wat 'n terugbetaling teruggesit het, op verkope waarvoor jy reeds betaal is"],
  ar: ["نقاط الولاء المُعادة", "حصتك من النقاط التي أعادها استرداد، على مبيعات دُفعت لك بالفعل"],
  bn: ["ফেরত পাওয়া লয়্যালটি পয়েন্ট", "যে বিক্রির টাকা আপনি আগেই পেয়েছেন, তাতে রিফান্ডে ফেরত যাওয়া পয়েন্টের আপনার অংশ"],
  de: ["Zurückerstattete Treuepunkte", "Ihr Anteil an Punkten, die eine Rückerstattung zurückgebucht hat, für Verkäufe, die Ihnen bereits ausgezahlt wurden"],
  es: ["Puntos de fidelidad devueltos", "tu parte de los puntos que un reembolso devolvió, en ventas que ya te pagaron"],
  fr: ["Points de fidélité restitués", "votre part des points qu'un remboursement a remis, sur des ventes déjà payées"],
  ha: ["Makin amincin da aka mayar", "rabonka na makin da maido da kuɗi ya mayar, a kan tallace-tallacen da an riga an biya ka"],
  hi: ["लौटाए गए लॉयल्टी पॉइंट", "उन बिक्री पर, जिनका भुगतान आपको मिल चुका है, रिफ़ंड से लौटे पॉइंट में आपका हिस्सा"],
  ig: ["Akara ntụkwasị obi a laghachiri", "òkè gị n'akara ntinye ego laghachiri weghachiri, n'ire ahịa e kwụziri gị ugwo"],
  ja: ["返却されたロイヤルティポイント", "すでに支払いを受けた売上で、返金によって戻ったポイントのうちのあなたの分"],
  nl: ["Teruggegeven loyaliteitspunten", "jouw aandeel in de punten die een terugbetaling heeft teruggezet, op verkopen waarvoor je al betaald bent"],
  sw: ["Pointi za uaminifu zilizorudishwa", "sehemu yako ya pointi ambazo marejesho yalirudisha, kwenye mauzo ambayo ulishalipwa"],
  tr: ["Geri verilen sadakat puanları", "zaten ödemesini aldığınız satışlarda, bir iadenin geri koyduğu puanlardaki payınız"],
  xh: ["Amanqaku othando abuyiselweyo", "isabelo sakho samanqaku abuyiselwe kukubuyisela imali, kwizithengiso ebesele ihlawulwe"],
  yo: ["Pọ́ìǹtì ìdúróṣinṣin tí a dá padà", "ìpín rẹ nínú pọ́ìǹtì tí ìdápadà owó dá padà, lórí títà tí a ti san fún ọ"],
  zh: ["退还的忠诚积分", "已向您付款的销售中，因退款而退回的积分里由您承担的部分"],
  zu: ["Amaphuzu othando abuyisiwe", "isabelo sakho samaphuzu abuyiswe ukubuyiselwa kwemali, ekuthengisweni osukhokhelwe kukho"],
};

const SUFFIXES = ["loyaltyFundingReturned", "loyaltyFundingReturnedHint"];

// The finance screens are translated into English and Bengali only.
const FINANCE = {
  en: {
    "finance.reliability.loyaltyFundingReturned": "Loyalty points given back",
    "finance.payout.adjustment.loyaltyFundingReturned": "Loyalty points given back",
    "finance.payout.adjustment.loyaltyFundingReturnedHint": "the vendor's share of points put back by a refund, on sales already paid out",
  },
  bn: {
    "finance.reliability.loyaltyFundingReturned": "ফেরত দেওয়া লয়্যালটি পয়েন্ট",
    "finance.payout.adjustment.loyaltyFundingReturned": "লয়্যালটি পয়েন্ট ফেরত",
    "finance.payout.adjustment.loyaltyFundingReturnedHint": "ইতিমধ্যে পরিশোধ হওয়া বিক্রিতে রিফান্ডে ফেরত যাওয়া পয়েন্টের বিক্রেতার অংশ",
  },
};

for (const locale of LOCALES) {
  const values = T[locale];
  if (!values || values.length !== SUFFIXES.length) throw new Error(`${locale}: expected ${SUFFIXES.length} strings`);
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  SUFFIXES.forEach((name, index) => {
    if (messageContract(T.en[index]) !== messageContract(values[index])) {
      throw new Error(`${locale} ${PAYOUT}${name} changes the message's arguments: ${values[index]}`);
    }
    setMessage(document, PAYOUT + name, values[index]);
  });
  for (const [key, value] of Object.entries(FINANCE[locale] ?? {})) setMessage(document, key, value);
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
