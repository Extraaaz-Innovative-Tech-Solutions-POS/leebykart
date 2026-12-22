import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the two warnings on Settings → Refer & Earn for a store whose own
 * currency has no amount set (`admin.settings.referral.friendCard.otherCurrencyOnly`
 * and `rewardCard.creditMissing`), in all 18 locales. The store sells in one
 * currency, and an amount saved for any other currency is read by nothing —
 * the friend's discount went uncapped and a store-credit reward never paid.
 * Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n" shape as the
 * other add-*-keys scripts, so each file's diff is just the new keys. Run once:
 * `node scripts/i18n/add-referral-store-currency-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

const PREFIX = "admin.settings.referral.";
const KEYS = ["friendCard.otherCurrencyOnly", "rewardCard.creditMissing"];

// Per locale, in the order above: amounts exist only for {others}, not for the
// store's own {currency}; and no credit at all is set for {currency}.
const T = {
  en: [
    "Set for {others}, but not for {currency}, the currency this store sells in — so it doesn't apply to its orders.",
    "No credit is set for {currency}, the currency this store sells in. Referrers won't be rewarded until you set one.",
  ],
  af: [
    "Gestel vir {others}, maar nie vir {currency} nie, die geldeenheid waarin hierdie winkel verkoop — dus geld dit nie vir sy bestellings nie.",
    "Geen krediet is vir {currency} gestel nie, die geldeenheid waarin hierdie winkel verkoop. Verwysers word nie beloon voordat jy een stel nie.",
  ],
  ar: [
    "تم الضبط لـ {others} ولكن ليس لـ {currency}، وهي العملة التي يبيع بها هذا المتجر — لذلك لا ينطبق على طلباته.",
    "لم يتم تحديد رصيد لـ {currency}، وهي العملة التي يبيع بها هذا المتجر. لن تتم مكافأة المُحيلين إلى أن تحدده.",
  ],
  bn: [
    "{others}-এর জন্য সেট করা আছে, কিন্তু {currency}-এর জন্য নেই — অথচ এই store ওই currency-তেই বিক্রি করে, তাই এটি এর order-এ প্রযোজ্য হবে না।",
    "{currency}-এর জন্য কোনো credit সেট করা নেই — অথচ এই store ওই currency-তেই বিক্রি করে। আপনি সেট না করা পর্যন্ত referrer-রা reward পাবেন না।",
  ],
  de: [
    "Für {others} festgelegt, aber nicht für {currency}, die Währung, in der dieser Store verkauft – daher gilt es nicht für seine Bestellungen.",
    "Für {currency}, die Währung, in der dieser Store verkauft, ist kein Guthaben festgelegt. Werber werden erst belohnt, wenn du eines festlegst.",
  ],
  es: [
    "Definido para {others}, pero no para {currency}, la moneda en la que vende esta tienda, así que no se aplica a sus pedidos.",
    "No hay crédito definido para {currency}, la moneda en la que vende esta tienda. Quien refiere no recibirá recompensa hasta que lo definas.",
  ],
  fr: [
    "Défini pour {others}, mais pas pour {currency}, la devise dans laquelle cette boutique vend — il ne s'applique donc pas à ses commandes.",
    "Aucun crédit n'est défini pour {currency}, la devise dans laquelle cette boutique vend. Les parrains ne seront pas récompensés tant que vous n'en définissez pas un.",
  ],
  ha: [
    "An saita don {others}, amma ba don {currency} ba, wato kuɗin shagon nan — don haka ba ya shafi odojinsa.",
    "Ba a saita kiredit don {currency} ba, wato kuɗin shagon nan. Ba za a ba masu shaida lada ba sai kun saita shi.",
  ],
  hi: [
    "{others} के लिए सेट है, लेकिन {currency} के लिए नहीं, जिस मुद्रा में यह स्टोर बेचता है — इसलिए यह इसके ऑर्डर पर लागू नहीं होता।",
    "{currency} के लिए कोई क्रेडिट सेट नहीं है, जिस मुद्रा में यह स्टोर बेचता है। जब तक आप इसे सेट नहीं करते, रेफ़रर को इनाम नहीं मिलेगा।",
  ],
  ig: [
    "E setịrị ya maka {others}, mana ọ bụghị maka {currency}, bụ ego ụlọ ahịa a — ya mere ọ dịghị emetụta oda ya.",
    "E setịghị kredit maka {currency}, bụ ego ụlọ ahịa a. A gaghị enye ndị kpọrọ ụgwọ ruo mgbe ị setịrị ya.",
  ],
  ja: [
    "{others} には設定されていますが、このストアが販売に使う通貨 {currency} には設定されていません。そのため、このストアの注文には適用されません。",
    "このストアが販売に使う通貨 {currency} のクレジットが設定されていません。設定するまで、紹介者には報酬が付与されません。",
  ],
  nl: [
    "Ingesteld voor {others}, maar niet voor {currency}, de valuta waarin deze winkel verkoopt — dus het geldt niet voor de bestellingen.",
    "Er is geen tegoed ingesteld voor {currency}, de valuta waarin deze winkel verkoopt. Verwijzers worden pas beloond als je dit instelt.",
  ],
  sw: [
    "Imewekwa kwa {others}, lakini si kwa {currency}, sarafu ambayo duka hili huuzia — kwa hiyo haitumiki kwa oda zake.",
    "Hakuna mkopo uliowekwa kwa {currency}, sarafu ambayo duka hili huuzia. Waalikaji hawatazawadiwa hadi uuweke.",
  ],
  tr: [
    "{others} için ayarlanmış, ancak bu mağazanın satış yaptığı para birimi olan {currency} için ayarlanmamış — bu yüzden siparişlerine uygulanmaz.",
    "Bu mağazanın satış yaptığı para birimi olan {currency} için kredi ayarlanmamış. Siz ayarlayana kadar davet edenler ödüllendirilmez.",
  ],
  xh: [
    "Isetiwe ku-{others}, kodwa hayi ku-{currency}, imali yevenkile le — ngoko ayisebenzi kuma-odolo ayo.",
    "Akukho tyala lisetiweyo ku-{currency}, imali yevenkile le. Abacebisi abayi kuvuzwa de ulisete.",
  ],
  yo: [
    "A ti ṣètò rẹ̀ fún {others}, ṣùgbọ́n kì í ṣe fún {currency}, owó ṣọ́ọ̀bù yìí — nítorí náà kò kan àwọn àṣẹ rẹ̀.",
    "A kò ṣètò kirẹ́díìtì fún {currency}, owó ṣọ́ọ̀bù yìí. A kò ní san ẹ̀san fún àwọn olùpè títí tí o fi ṣètò rẹ̀.",
  ],
  zh: [
    "已为 {others} 设置，但未为 {currency}（本店铺的销售币种）设置，因此不适用于本店铺的订单。",
    "尚未为 {currency}（本店铺的销售币种）设置购物金。设置之前，推荐人不会获得奖励。",
  ],
  zu: [
    "Isethiwe ku-{others}, kodwa hhayi ku-{currency}, imali yesitolo lesi — ngakho ayisebenzi kuma-oda aso.",
    "Asikho isikweletu esisethiwe ku-{currency}, imali yesitolo lesi. Abadlulisayo abayikuklonyeliswa uze usisethe.",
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
