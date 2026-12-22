import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the amount boxes on Settings → Refer & Earn now show one box in the
 * store's own currency with the code beside it, instead of a per-currency list.
 * That rewrites three hints that said "per currency. Store currency: {currency}"
 * and adds the two placeholders that say what a blank box means
 * (`admin.settings.referral.friendCard.noLimit`, `.noMinimum`), in all 18
 * locales. Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n"
 * shape as the other add-*-keys scripts, so each file's diff is just these keys.
 * Run once: `node scripts/i18n/add-referral-amount-field-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

const PREFIX = "admin.settings.referral.";
const KEYS = [
  "friendCard.maxByCurrencyHint",
  "friendCard.minOrderByCurrencyHint",
  "rewardCard.byCurrencyHint",
  "friendCard.noLimit",
  "friendCard.noMinimum",
];

// Per locale, in the order above: the most the discount takes off an order;
// the smallest order the code applies to; what the referrer earns; and the two
// placeholders. None of them takes an argument.
const T = {
  en: [
    "The most the discount takes off an order. Leave empty for no limit.",
    "The smallest order the code applies to. Leave empty to apply to any order.",
    "What the referrer earns for each referral.",
    "No limit",
    "No minimum",
  ],
  af: [
    "Die meeste wat die afslag van 'n bestelling aftrek. Los leeg vir geen limiet.",
    "Die kleinste bestelling waarop die kode van toepassing is. Los leeg vir enige bestelling.",
    "Wat die verwyser vir elke verwysing verdien.",
    "Geen limiet",
    "Geen minimum",
  ],
  ar: [
    "أقصى ما يخصمه الخصم من الطلب. اتركه فارغًا لعدم وجود حد.",
    "أصغر طلب يُطبَّق عليه الرمز. اتركه فارغًا ليُطبَّق على أي طلب.",
    "ما يكسبه المُحيل عن كل إحالة.",
    "بلا حد",
    "بلا حد أدنى",
  ],
  bn: [
    "একটি order-এ discount সর্বোচ্চ কতটা বাদ দেয়। সীমা না চাইলে ফাঁকা রাখুন।",
    "যে ছোট order-এ code কাজ করে। সব order-এ কাজ করাতে চাইলে ফাঁকা রাখুন।",
    "প্রতিটি referral-এ referrer কী পায়।",
    "কোনো সীমা নেই",
    "কোনো সর্বনিম্ন নেই",
  ],
  de: [
    "Der Höchstbetrag, den der Rabatt von einer Bestellung abzieht. Leer lassen für keine Begrenzung.",
    "Der kleinste Bestellwert, für den der Code gilt. Leer lassen, damit er für jede Bestellung gilt.",
    "Was der Werber für jede Empfehlung erhält.",
    "Keine Begrenzung",
    "Kein Mindestwert",
  ],
  es: [
    "Lo máximo que descuenta de un pedido. Déjalo vacío para no poner límite.",
    "El pedido más pequeño al que aplica el código. Déjalo vacío para que aplique a cualquier pedido.",
    "Lo que gana quien refiere por cada referido.",
    "Sin límite",
    "Sin mínimo",
  ],
  fr: [
    "Le maximum que la remise déduit d'une commande. Laissez vide pour ne pas fixer de limite.",
    "La plus petite commande à laquelle le code s'applique. Laissez vide pour l'appliquer à toute commande.",
    "Ce que gagne le parrain pour chaque parrainage.",
    "Aucune limite",
    "Aucun minimum",
  ],
  ha: [
    "Mafi yawan abin da ragi yake cirewa daga oda. Bar shi fanko idan babu iyaka.",
    "Mafi ƙarancin oda da lambar take aiki a kai. Bar shi fanko don ta yi aiki a kan kowace oda.",
    "Abin da mai shaida yake samu a kan kowace shaida.",
    "Babu iyaka",
    "Babu mafi ƙanƙanta",
  ],
  hi: [
    "छूट एक ऑर्डर से अधिकतम कितना काटती है। सीमा न चाहिए तो खाली छोड़ें।",
    "वह सबसे छोटा ऑर्डर जिस पर कोड लागू होता है। हर ऑर्डर पर लागू करने के लिए खाली छोड़ें।",
    "हर रेफ़रल पर रेफ़रर को क्या मिलता है।",
    "कोई सीमा नहीं",
    "कोई न्यूनतम नहीं",
  ],
  ig: [
    "Ọnụ ahịa mbelata kachasị ewepụ n'oda. Hapụ ya efu ma ọ bụrụ na enweghị oke.",
    "Ahịa kacha nta nke koodu a na-arụ ọrụ na ya. Hapụ ya efu ka ọ rụọ ọrụ n'oda ọ bụla.",
    "Ihe onye kpọrọ ya na-enweta n'nkpọ ọ bụla.",
    "Enweghị oke",
    "Enweghị ọnụ ọgụgụ kacha nta",
  ],
  ja: [
    "1回の注文から割引が差し引く最大額。上限なしにするには空欄のままにします。",
    "このコードが適用される最小注文額。すべての注文に適用するには空欄のままにします。",
    "紹介1件ごとに紹介者が獲得する額。",
    "上限なし",
    "下限なし",
  ],
  nl: [
    "Het maximale bedrag dat de korting van een bestelling aftrekt. Laat leeg voor geen limiet.",
    "De kleinste bestelling waarop de code van toepassing is. Laat leeg om hem op elke bestelling toe te passen.",
    "Wat de verwijzer voor elke verwijzing verdient.",
    "Geen limiet",
    "Geen minimum",
  ],
  sw: [
    "Kiwango cha juu zaidi punguzo linapunguza kwenye oda. Acha wazi kama hakuna kikomo.",
    "Oda ndogo zaidi ambayo msimbo huu unatumika. Acha wazi ili itumike kwa oda yoyote.",
    "Kile mwalikaji anapata kwa kila mwaliko.",
    "Hakuna kikomo",
    "Hakuna kiwango cha chini",
  ],
  tr: [
    "İndirimin bir siparişten en fazla ne kadar düşeceği. Sınır istemiyorsanız boş bırakın.",
    "Kodun uygulandığı en küçük sipariş. Her siparişe uygulanması için boş bırakın.",
    "Davet edenin her davet için kazandığı.",
    "Sınır yok",
    "Minimum yok",
  ],
  xh: [
    "Oko kukhulu isaphulelo esikhutshwayo kwi-oda. Shiya ingenanto ukuba akukho mda.",
    "Ioda encinci apho ikhowudi isebenza kuyo. Shiya ingenanto ukuze isebenze kuwo wonke ama-oda.",
    "Oko umcebisi akuzuzayo ngokucebisa ngasinye.",
    "Akukho mda",
    "Akukho ubuncinci",
  ],
  yo: [
    "Iye tí ẹ̀dínwó náà lè yọ kúrò nínú ìbéèrè kan jù. Fi sílẹ̀ ní òfo bí kò bá sí ààlà.",
    "Ìbéèrè tí ó kéré jùlọ tí àmì náà ṣiṣẹ́ sí. Fi sílẹ̀ ní òfo kí ó ṣiṣẹ́ lórí ìbéèrè èyíkéyìí.",
    "Ohun tí olùpè náà jèrè fún ìpè kọ̀ọ̀kan.",
    "Kò sí ààlà",
    "Kò sí ìwọ̀n tó kéré jùlọ",
  ],
  zh: [
    "折扣从一笔订单中最多可抵扣的金额。不设上限请留空。",
    "该代码适用的最小订单金额。适用于任何订单请留空。",
    "推荐人每成功推荐一次获得的金额。",
    "无上限",
    "无下限",
  ],
  zu: [
    "Okuningi kakhulu isaphulelo esisikhipha ku-oda. Yeka ingenalutho uma kungekho umkhawulo.",
    "I-oda encane kakhulu lapho ikhodi isebenza. Yeka ingenalutho ukuze isebenze kuwo wonke ama-oda.",
    "Lokho umuntu odlulisayo akuzuzayo ngokudluliselwa ngakunye.",
    "Akukho mkhawulo",
    "Akukho ubuncane",
  ],
};

for (const locale of LOCALES) {
  const values = T[locale];
  if (!values || values.length !== KEYS.length) throw new Error(`${locale}: expected ${KEYS.length} strings`);
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  KEYS.forEach((name, index) => {
    if (messageContract(T.en[index]) !== messageContract(values[index])) {
      throw new Error(`${locale} ${PREFIX}${name} changes the message's arguments: ${values[index]}`);
    }
    setMessage(document, PREFIX + name, values[index]);
  });
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
