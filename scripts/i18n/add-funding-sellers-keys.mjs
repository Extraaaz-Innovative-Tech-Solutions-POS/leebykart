import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the row in Settings → Order Settings that says how many sellers pay
 * for loyalty points and links to them (`admin.settings.orders.*`), in all 18
 * locales. Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n" shape
 * as the other add-*-keys scripts, so each file's diff is just the new keys.
 * Run once: `node scripts/i18n/add-funding-sellers-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

const PREFIX = "admin.settings.orders.";
const SUFFIXES = [
  "loyaltyVendorFundingSellers",
  "loyaltyVendorFundingSellersHint",
  "loyaltyVendorFundingSellersCount",
  "loyaltyVendorFundingSellersSee",
];

// Per locale, in the order above: the row's label, its hint, the count on the
// button (a plural of `count`), and the button's text while the count loads.
const T = {
  en: [
    "Sellers paying for points",
    "Sellers who have chosen this in their own settings. Only they pay a share; everyone else is paid in full.",
    "{count, plural, one {# seller} other {# sellers}}",
    "See who",
  ],
  af: [
    "Verkopers wat vir punte betaal",
    "Verkopers wat dit in hul eie instellings gekies het. Net hulle betaal 'n deel; almal anders word ten volle betaal.",
    "{count, plural, one {# verkoper} other {# verkopers}}",
    "Kyk wie",
  ],
  ar: [
    "البائعون الذين يموّلون النقاط",
    "البائعون الذين اختاروا ذلك في إعداداتهم الخاصة. هم وحدهم يدفعون حصة، أما الآخرون فيحصلون على المبلغ كاملًا.",
    "{count, plural, one {# بائع} two {# بائعان} few {# بائعين} many {# بائعًا} other {# بائع}}",
    "عرض من هم",
  ],
  bn: [
    "যেসব বিক্রেতা পয়েন্টের খরচ দেন",
    "যাঁরা নিজেদের সেটিংসে এটি বেছে নিয়েছেন। শুধু তাঁরাই একটি অংশ বহন করেন; বাকি সবাই পুরো টাকা পান।",
    "{count, plural, one {# জন বিক্রেতা} other {# জন বিক্রেতা}}",
    "কারা দেখুন",
  ],
  de: [
    "Verkäufer, die Punkte finanzieren",
    "Verkäufer, die das in ihren eigenen Einstellungen gewählt haben. Nur sie tragen einen Anteil; alle anderen werden voll ausgezahlt.",
    "{count, plural, one {# Verkäufer} other {# Verkäufer}}",
    "Anzeigen, wer",
  ],
  es: [
    "Vendedores que financian puntos",
    "Vendedores que lo han elegido en sus propios ajustes. Solo ellos pagan una parte; a los demás se les paga completo.",
    "{count, plural, one {# vendedor} other {# vendedores}}",
    "Ver quiénes",
  ],
  fr: [
    "Vendeurs qui financent des points",
    "Vendeurs qui l'ont choisi dans leurs propres réglages. Seuls eux paient une part ; les autres sont payés en totalité.",
    "{count, plural, one {# vendeur} other {# vendeurs}}",
    "Voir lesquels",
  ],
  ha: [
    "Masu sayarwa da ke ɗaukar nauyin makin",
    "Masu sayarwa da suka zaɓi hakan a saitunansu. Su kaɗai ke biyan wani kaso; ana biyan sauran cikakke.",
    "{count, plural, one {mai sayarwa #} other {masu sayarwa #}}",
    "Duba su wane ne",
  ],
  hi: [
    "पॉइंट का खर्च उठाने वाले विक्रेता",
    "वे विक्रेता जिन्होंने अपनी सेटिंग में इसे चुना है। केवल वही एक हिस्सा देते हैं; बाकी सबको पूरा भुगतान मिलता है।",
    "{count, plural, one {# विक्रेता} other {# विक्रेता}}",
    "देखें कौन",
  ],
  ig: [
    "Ndị na-ere ahịa na-akwụ ụgwọ akara",
    "Ndị na-ere ahịa họọrọ nke a na nhazi nke ha. Naanị ha na-akwụ òkè; a na-akwụ ndị ọzọ ụgwọ zuru ezu.",
    "{count, plural, other {# ndị na-ere ahịa}}",
    "Hụ ndị ọ bụ",
  ],
  ja: [
    "ポイントを負担する出品者",
    "ご自身の設定でこれを選んだ出品者です。負担するのはその出品者だけで、他の出品者には全額が支払われます。",
    "{count, plural, other {#人}}",
    "対象を見る",
  ],
  nl: [
    "Verkopers die punten financieren",
    "Verkopers die dit in hun eigen instellingen hebben gekozen. Alleen zij betalen een deel; alle anderen krijgen het volledige bedrag.",
    "{count, plural, one {# verkoper} other {# verkopers}}",
    "Bekijk wie",
  ],
  sw: [
    "Wauzaji wanaogharamia pointi",
    "Wauzaji waliochagua hili kwenye mipangilio yao wenyewe. Ni wao pekee wanaolipa sehemu; wengine hulipwa kikamilifu.",
    "{count, plural, one {muuzaji #} other {wauzaji #}}",
    "Tazama ni nani",
  ],
  tr: [
    "Puanları finanse eden satıcılar",
    "Bunu kendi ayarlarında seçen satıcılar. Yalnızca onlar bir pay öder; diğerlerine tam ödeme yapılır.",
    "{count, plural, one {# satıcı} other {# satıcı}}",
    "Kimler olduğunu gör",
  ],
  xh: [
    "Abathengisi abahlawula amanqaku",
    "Abathengisi abakhethe oku kuseto lwabo. Bobodwa abahlawula isahlulo; abanye bahlawulwa ngokupheleleyo.",
    "{count, plural, one {umthengisi #} other {abathengisi #}}",
    "Jonga ngoobani",
  ],
  yo: [
    "Àwọn olùtajà tó ń san owó pọ́ìǹtì",
    "Àwọn olùtajà tí wọ́n yàn èyí nínú ètò tiwọn. Àwọn nìkan ni wọ́n ń san ìpín kan; a máa ń san gbogbo owó fún àwọn yòókù.",
    "{count, plural, other {olùtajà #}}",
    "Wo àwọn wo ni",
  ],
  zh: [
    "承担积分费用的卖家",
    "在自己的设置中选择了此项的卖家。只有他们承担一部分；其他卖家全额结算。",
    "{count, plural, other {#位卖家}}",
    "查看是谁",
  ],
  zu: [
    "Abathengisi abakhokhela amaphuzu",
    "Abathengisi abakukhethile kuzilungiselelo zabo. Yibo kuphela abakhokha ingxenye; abanye bakhokhelwa ngokugcwele.",
    "{count, plural, one {umthengisi #} other {abathengisi #}}",
    "Bheka ukuthi baobani",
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
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
