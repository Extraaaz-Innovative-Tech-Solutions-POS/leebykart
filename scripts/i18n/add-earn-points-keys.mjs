import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: "you'll earn about N points" on the product page, in the cart and at
 * the checkout (`common.earnPointsItem`, `common.earnPointsOrder`,
 * `common.earnPointsHint`), in all 18 locales. They live in `common` because it
 * is the namespace every storefront page carries; the checkout and account ones
 * are route-scoped (lib/i18n/surface-messages.ts). The hint is the Points page's
 * own line about when points can be spent, copied from each locale.
 *
 * Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n" shape as the
 * other add-*-keys scripts, so each file's diff is just the new keys.
 * Run once: `node scripts/i18n/add-earn-points-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

// Per locale: on an item (a product page), and on an order (cart, checkout).
// `points` is a number, so each carries its plural; "about" because tier and
// discounts settle the figure when the order is paid.
const T = {
  en: [
    "Earn about {points, plural, one {# point} other {# points}} with this item",
    "You'll earn about {points, plural, one {# point} other {# points}} on this order",
  ],
  af: [
    "Verdien ongeveer {points, plural, one {# punt} other {# punte}} met hierdie item",
    "Jy verdien ongeveer {points, plural, one {# punt} other {# punte}} met hierdie bestelling",
  ],
  ar: [
    "اكسب حوالي {points, plural, one {# نقطة} two {نقطتين} few {# نقاط} many {# نقطة} other {# نقطة}} مع هذا المنتج",
    "ستكسب حوالي {points, plural, one {# نقطة} two {نقطتين} few {# نقاط} many {# نقطة} other {# نقطة}} من هذا الطلب",
  ],
  bn: [
    "এই পণ্যে প্রায় {points, plural, one {# পয়েন্ট} other {# পয়েন্ট}} পাবেন",
    "এই অর্ডারে প্রায় {points, plural, one {# পয়েন্ট} other {# পয়েন্ট}} পাবেন",
  ],
  de: [
    "Sammeln Sie ca. {points, plural, one {# Punkt} other {# Punkte}} mit diesem Artikel",
    "Sie erhalten ca. {points, plural, one {# Punkt} other {# Punkte}} für diese Bestellung",
  ],
  es: [
    "Gana unos {points, plural, one {# punto} other {# puntos}} con este artículo",
    "Ganarás unos {points, plural, one {# punto} other {# puntos}} con este pedido",
  ],
  fr: [
    "Gagnez environ {points, plural, one {# point} other {# points}} avec cet article",
    "Vous gagnerez environ {points, plural, one {# point} other {# points}} avec cette commande",
  ],
  ha: [
    "Ka samu kusan {points, plural, one {maki #} other {maki #}} da wannan kayan",
    "Za ka samu kusan {points, plural, one {maki #} other {maki #}} daga wannan oda",
  ],
  hi: [
    "इस आइटम से लगभग {points, plural, one {# पॉइंट} other {# पॉइंट}} पाएँ",
    "इस ऑर्डर पर आपको लगभग {points, plural, one {# पॉइंट} other {# पॉइंट}} मिलेंगे",
  ],
  ig: [
    "{points, plural, other {Nweta ihe dị ka akara # site na ngwaahịa a}}",
    "{points, plural, other {Ị ga-enweta ihe dị ka akara # site n'iwu a}}",
  ],
  ja: [
    "この商品で約{points, plural, other {#ポイント}}獲得",
    "このご注文で約{points, plural, other {#ポイント}}獲得できます",
  ],
  nl: [
    "Verdien ongeveer {points, plural, one {# punt} other {# punten}} met dit artikel",
    "Je verdient ongeveer {points, plural, one {# punt} other {# punten}} met deze bestelling",
  ],
  sw: [
    "Pata takriban {points, plural, one {pointi #} other {pointi #}} kwa bidhaa hii",
    "Utapata takriban {points, plural, one {pointi #} other {pointi #}} kwa oda hii",
  ],
  tr: [
    "Bu ürünle yaklaşık {points, plural, one {# puan} other {# puan}} kazanın",
    "Bu siparişle yaklaşık {points, plural, one {# puan} other {# puan}} kazanacaksınız",
  ],
  xh: [
    "Fumana malunga {points, plural, one {inqaku #} other {amanqaku #}} ngale mveliso",
    "Uya kufumana malunga {points, plural, one {inqaku #} other {amanqaku #}} kule oda",
  ],
  yo: [
    "Gba nǹkan bí {points, plural, other {# pọ́ìǹtì}} pẹ̀lú ọjà yìí",
    "Wàá gba nǹkan bí {points, plural, other {# pọ́ìǹtì}} lórí àṣẹ yìí",
  ],
  zh: [
    "购买此商品可获得约{points, plural, other {#}}积分",
    "此订单预计可获得约{points, plural, other {#}}积分",
  ],
  zu: [
    "Thola cishe {points, plural, one {iphuzu #} other {amaphuzu #}} ngalo mkhiqizo",
    "Uzothola cishe {points, plural, one {iphuzu #} other {amaphuzu #}} kule oda",
  ],
};

for (const locale of LOCALES) {
  const values = T[locale];
  if (!values || values.length !== 2) throw new Error(`${locale}: expected 2 strings`);
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  ["earnPointsItem", "earnPointsOrder"].forEach((name, index) => {
    if (messageContract(T.en[index]) !== messageContract(values[index])) {
      throw new Error(`${locale} common.${name} changes the message's arguments: ${values[index]}`);
    }
    setMessage(document, `common.${name}`, values[index]);
  });
  // The Points page's line about when points can be spent, in the same words.
  setMessage(document, "common.earnPointsHint", document.account.pointsWaitingHint);
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
