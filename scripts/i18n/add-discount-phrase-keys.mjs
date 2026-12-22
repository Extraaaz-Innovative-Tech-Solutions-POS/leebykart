import { readFile, writeFile } from "node:fs/promises";
import { setMessage } from "./messages.mjs";

/**
 * One-off: the two `admin.phrases.*` keys the "New customers only" toggle
 * on Discounts needs (`tests/admin-phrase-localization.test.tsx` requires
 * every `useAdminPhrase()` call's English text to be registered there).
 * Same JSON.parse → mutate → JSON.stringify shape as add-referral-keys.mjs.
 */

const T = {
  "admin.phrases.new_customers_only": {
    en: "New customers only",
    bn: "শুধু নতুন ক্রেতাদের জন্য",
    ar: "للعملاء الجدد فقط",
    es: "Solo clientes nuevos",
    fr: "Nouveaux clients uniquement",
    de: "Nur für Neukunden",
    tr: "Sadece yeni müşteriler",
    hi: "केवल नए ग्राहक",
    nl: "Alleen nieuwe klanten",
    zh: "仅限新顾客",
    ja: "新規顧客のみ",
    zu: "Amakhasimende amasha kuphela",
    xh: "Abathengi abatsha kuphela",
    af: "Slegs nuwe kliënte",
    sw: "Wateja wapya tu",
    ha: "Sabbin abokan ciniki kawai",
    yo: "Àwọn oníbàárà tuntun nìkan",
    ig: "Ndị ahịa ọhụrụ naanị",
  },
  "admin.phrases.refused_if_the_shopper_has_an_earlier_paid_order": {
    en: "Refused if the shopper has an earlier paid order.",
    bn: "ক্রেতার আগে পেইড অর্ডার থাকলে এই কোড প্রত্যাখ্যাত হবে।",
    ar: "يُرفض إذا كان لدى المتسوق طلب مدفوع سابق.",
    es: "Se rechaza si el comprador tiene un pedido pagado anterior.",
    fr: "Refusé si l'acheteur a une commande payée antérieure.",
    de: "Abgelehnt, wenn der Käufer bereits eine bezahlte Bestellung hat.",
    tr: "Alıcının daha önce ödenmiş bir siparişi varsa reddedilir.",
    hi: "यदि खरीदार का पहले से भुगतान किया हुआ ऑर्डर है तो अस्वीकृत।",
    nl: "Geweigerd als de koper al een betaalde bestelling heeft.",
    zh: "若该顾客已有付款订单，则拒绝使用。",
    ja: "購入者に以前の支払い済み注文がある場合は拒否されます。",
    zu: "Kunqatshwa uma umthengi enge-oda elikhokhiwe ngaphambili.",
    xh: "Kwaliwa ukuba umthengi unoda olubhataliweyo kwangaphambili.",
    af: "Geweier as die koper reeds 'n betaalde bestelling het.",
    sw: "Inakataliwa ikiwa mnunuzi ana oda iliyolipiwa awali.",
    ha: "Ana ƙi idan mai siye yana da odar da aka riga aka biya.",
    yo: "A óò kọ̀ ọ́ tí oníbàárà bá ti ní ìbéèrè tí a ti san lẹ́yìn.",
    ig: "A na-ajụ ya ma ọ bụrụ na onye ahịa nwere ahịa akwụla ụgwọ na mbụ.",
  },
};

for (const locale of [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
]) {
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  for (const [key, byLocale] of Object.entries(T)) {
    const value = byLocale[locale];
    if (!value) throw new Error(`Missing ${locale} translation for ${key}`);
    setMessage(document, key, value);
  }
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
