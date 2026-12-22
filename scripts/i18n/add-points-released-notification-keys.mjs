import { readFile, writeFile } from "node:fs/promises";
import { setMessage } from "./messages.mjs";

/**
 * One-off: the "Points released" row on Settings → Notifications → Customers
 * (`admin.settings.notifications.events.customer.loyaltyPointsReleased`), in all
 * 18 locales — its name and the line under it. The words for "points" and
 * "Accounts only" are the ones the two sibling rows (`loyaltyTier`,
 * `loyaltyPoints`) already use in each locale. Same JSON.parse → mutate →
 * JSON.stringify(data, null, 2) + "\n" shape as the other add-*-keys scripts, so
 * each file's diff is just the new keys.
 * Run once: `node scripts/i18n/add-points-released-notification-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

const PREFIX = "admin.settings.notifications.events.customer.loyaltyPointsReleased";

// Per locale: [title, hint].
const T = {
  en: ["Points released", "Told when an order's points can be spent. Accounts only."],
  af: ["Punte vrygestel", "Wanneer 'n bestelling se punte spandeer kan word. Net vir rekeninge."],
  ar: ["تحرير النقاط", "عندما يمكن إنفاق نقاط الطلب. للحسابات فقط."],
  bn: ["পয়েন্ট ব্যবহারযোগ্য হয়েছে", "কোনো অর্ডারের পয়েন্ট খরচ করা যাওয়ার সময় জানানো হয়। শুধু অ্যাকাউন্টের জন্য।"],
  de: ["Punkte freigegeben", "Wenn die Punkte einer Bestellung eingelöst werden können. Nur für Konten."],
  es: ["Puntos liberados", "Cuando los puntos de un pedido ya se pueden usar. Solo para cuentas."],
  fr: ["Points débloqués", "Quand les points d'une commande peuvent être utilisés. Comptes uniquement."],
  ha: ["An saki maki", "Ana sanar lokacin da za a iya kashe makin oda. Asusu kawai."],
  hi: ["पॉइंट उपलब्ध हुए", "किसी ऑर्डर के पॉइंट खर्च करने लायक होने पर बताया जाता है। केवल खातों के लिए।"],
  ig: ["A hapụla akara", "A na-agwa mgbe a pụrụ iji akara iwu ọ bụla. Naanị maka akaụntụ."],
  ja: ["ポイントが利用可能に", "注文のポイントが使えるようになったとき。アカウントのみ。"],
  nl: ["Punten vrijgegeven", "Wanneer de punten van een bestelling gebruikt kunnen worden. Alleen voor accounts."],
  sw: ["Pointi zimeachiliwa", "Hutolewa taarifa pointi za oda zinapoweza kutumika. Akaunti pekee."],
  tr: ["Puanlar serbest bırakıldı", "Bir siparişin puanları harcanabilir olduğunda. Yalnızca hesaplar için."],
  xh: ["Amanqaku akhutshiwe", "Xa amanqaku e-oda enokusetyenziswa. Ii-akhawunti kuphela."],
  yo: ["A ti tú àwọn pọ́ìǹtì sílẹ̀", "Nígbà tí a lè lo àwọn pọ́ìǹtì àṣẹ kan. Fún àwọn àkọọ́lẹ̀ nìkan."],
  zh: ["积分已解锁", "订单积分可以使用时通知。仅限账户。"],
  zu: ["Amaphuzu akhishwe", "Uma amaphuzu e-oda engasetshenziswa. Ama-akhawunti kuphela."],
};

for (const locale of LOCALES) {
  const values = T[locale];
  if (!values || values.length !== 2) throw new Error(`${locale}: expected a title and a hint`);
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  setMessage(document, `${PREFIX}.title`, values[0]);
  setMessage(document, `${PREFIX}.hint`, values[1]);
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
