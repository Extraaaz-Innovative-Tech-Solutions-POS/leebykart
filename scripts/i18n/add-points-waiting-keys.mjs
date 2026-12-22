import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the lines under "Waiting to be released" on the shopper's Points
 * page (`account.pointsWaiting*`), in all 18 locales — for each order whose
 * points are waiting, why, and from when. The order label is the one the chat
 * already uses (`chat.messageOrder.title`), so the word for "order" is the same
 * everywhere. Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n"
 * shape as the other add-*-keys scripts, so each file's diff is just the new
 * keys. Run once: `node scripts/i18n/add-points-waiting-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

const PREFIX = "account.";
const SUFFIXES = [
  "pointsWaitingDelivery",
  "pointsWaitingWindow",
  "pointsWaitingPayment",
  "pointsWaitingSoon",
  "pointsWaitingMore",
];

// Per locale, in the order above: not delivered yet; the return window ends on
// {date}; the payment has not cleared; nothing holds them but the next run of
// the release job; and how many more orders there are than the page lists.
const T = {
  en: [
    "Waiting for delivery",
    "Ready to spend from {date}",
    "Waiting for the payment to clear",
    "Being released now",
    "{count, plural, one {and # more order} other {and # more orders}}",
  ],
  af: [
    "Wag vir aflewering",
    "Gereed om te spandeer vanaf {date}",
    "Wag dat die betaling uitklaar",
    "Word nou vrygestel",
    "{count, plural, one {en nog # bestelling} other {en nog # bestellings}}",
  ],
  ar: [
    "بانتظار التسليم",
    "جاهزة للاستخدام من {date}",
    "بانتظار اكتمال الدفع",
    "جارٍ تحريرها الآن",
    "{count, plural, one {و# طلب آخر} two {وطلبان آخران} few {و# طلبات أخرى} many {و# طلبًا آخر} other {و# طلب آخر}}",
  ],
  bn: [
    "ডেলিভারির অপেক্ষায়",
    "{date} থেকে খরচের জন্য প্রস্তুত",
    "পেমেন্ট সম্পন্ন হওয়ার অপেক্ষায়",
    "এখন রিলিজ হচ্ছে",
    "{count, plural, one {আরও # টি অর্ডার} other {আরও # টি অর্ডার}}",
  ],
  de: [
    "Warten auf die Lieferung",
    "Einsatzbereit ab {date}",
    "Warten auf den Zahlungseingang",
    "Wird gerade freigegeben",
    "{count, plural, one {und # weitere Bestellung} other {und # weitere Bestellungen}}",
  ],
  es: [
    "En espera de la entrega",
    "Listos para gastar desde el {date}",
    "En espera de que se confirme el pago",
    "Se están liberando ahora",
    "{count, plural, one {y # pedido más} other {y # pedidos más}}",
  ],
  fr: [
    "En attente de livraison",
    "Prêts à dépenser dès le {date}",
    "En attente de la confirmation du paiement",
    "En cours de libération",
    "{count, plural, one {et # autre commande} other {et # autres commandes}}",
  ],
  ha: [
    "Ana jiran isarwa",
    "A shirye don kashewa daga {date}",
    "Ana jiran biyan kuɗin ya kammala",
    "Ana sakin su yanzu",
    "{count, plural, one {da wani oda #} other {da wasu oda #}}",
  ],
  hi: [
    "डिलीवरी की प्रतीक्षा में",
    "{date} से खर्च करने के लिए तैयार",
    "भुगतान पूरा होने की प्रतीक्षा में",
    "अभी जारी किए जा रहे हैं",
    "{count, plural, one {और # ऑर्डर} other {और # ऑर्डर}}",
  ],
  ig: [
    "Na-eche ka e nyefee ngwaahịa",
    "Dị njikere iji site na {date}",
    "Na-eche ka ịkwụ ụgwọ mezuo",
    "A na-ahapụ ha ugbu a",
    "{count, plural, other {na iwu # ndị ọzọ}}",
  ],
  ja: [
    "配送待ち",
    "{date}からご利用いただけます",
    "お支払いの確認待ち",
    "ただいま付与中",
    "{count, plural, other {ほか#件の注文}}",
  ],
  nl: [
    "Wachten op levering",
    "Klaar om uit te geven vanaf {date}",
    "Wachten tot de betaling is verwerkt",
    "Wordt nu vrijgegeven",
    "{count, plural, one {en nog # bestelling} other {en nog # bestellingen}}",
  ],
  sw: [
    "Inasubiri kuletewa",
    "Tayari kutumika kuanzia {date}",
    "Inasubiri malipo yakamilike",
    "Zinaachiliwa sasa",
    "{count, plural, one {na oda # nyingine} other {na oda # nyingine}}",
  ],
  tr: [
    "Teslimat bekleniyor",
    "{date} tarihinden itibaren harcamaya hazır",
    "Ödemenin tamamlanması bekleniyor",
    "Şimdi serbest bırakılıyor",
    "{count, plural, one {ve # sipariş daha} other {ve # sipariş daha}}",
  ],
  xh: [
    "Ilindele ukuhanjiswa",
    "Alungele ukusetyenziswa ukususela ngo-{date}",
    "Ilindele ukuba intlawulo igqibezele",
    "Ziyakhululwa ngoku",
    "{count, plural, one {Enye: i-oda #} other {Ezinye: ii-oda #}}",
  ],
  yo: [
    "Ó ń dúró de ìfijíṣẹ́",
    "Ó ṣetán láti lò láti {date}",
    "Ó ń dúró kí ìsanwó parí",
    "Wọ́n ń tú wọn sílẹ̀ nísinsin yìí",
    "{count, plural, other {àti àṣẹ # míìràn}}",
  ],
  zh: [
    "等待送达",
    "自{date}起可使用",
    "等待付款完成",
    "正在释放",
    "{count, plural, other {另有#个订单}}",
  ],
  zu: [
    "Ilindele ukulethwa",
    "Asekulungele ukusetshenziswa kusukela ngo-{date}",
    "Ilindele ukuthi inkokhelo iphelele",
    "Iyakhululwa manje",
    "{count, plural, one {Elinye: i-oda #} other {Ezinye: ama-oda #}}",
  ],
};

for (const locale of LOCALES) {
  const values = T[locale];
  if (!values || values.length !== SUFFIXES.length) throw new Error(`${locale}: expected ${SUFFIXES.length} strings`);
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  SUFFIXES.forEach((name, index) => {
    if (messageContract(T.en[index]) !== messageContract(values[index])) {
      throw new Error(`${locale} ${PREFIX}${name} changes the message's arguments: ${values[index]}`);
    }
    setMessage(document, PREFIX + name, values[index]);
  });
  // The label is the chat's own, so "order" reads the same wherever it appears.
  setMessage(document, `${PREFIX}pointsWaitingOrder`, document.chat.messageOrder.title);
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
