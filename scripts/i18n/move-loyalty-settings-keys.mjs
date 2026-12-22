import { readFile, writeFile } from "node:fs/promises";
import { messageContract } from "./messages.mjs";

/**
 * One-off: loyalty's settings left Order Settings for their own page
 * (Settings → Loyalty), with an on/off switch for the whole programme. In all
 * 18 locales this moves the loyalty messages from `admin.settings.orders.*` to
 * `admin.settings.loyalty.*`, without the `loyalty` prefix
 * (`loyaltyRedeemEnabled` → `redeemEnabled`), drops the old row label
 * (`loyaltyHeading`, now the page's `title`), and adds the page's own few
 * messages.
 *
 * Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n" shape as the
 * other i18n scripts; the new block is placed right after `orders`. Every
 * translation must carry the English message's arguments exactly (checked).
 * Run once: `node scripts/i18n/move-loyalty-settings-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

// Per locale, in this order: the page's description while on and while off,
// the first card's title, the earn-rate row's label.
const NEW = ["description", "descriptionOff", "earnSpendHeading", "spendPerPoint"];
const T = {
  en: [
    "Customers earn points on paid orders and spend them at checkout and at the till.",
    "Off: customers earn no points and cannot spend any, and points are hidden from the store. What customers hold is kept for when it is switched on again.",
    "Earning and spending",
    "Spend for one point",
  ],
  af: [
    "Kliënte verdien punte op betaalde bestellings en spandeer dit by die kassa en by die toonbank.",
    "Af: kliënte verdien geen punte nie en kan geen spandeer nie, en punte word oral weggesteek. Wat kliënte reeds het, word gehou vir wanneer dit weer aangeskakel word.",
    "Verdien en spandeer",
    "Besteding vir een punt",
  ],
  ar: [
    "يكسب العملاء نقاطًا على الطلبات المدفوعة وينفقونها عند الدفع وفي نقطة البيع.",
    "معطّل: لا يكسب العملاء أي نقاط ولا يمكنهم إنفاقها، وتُخفى النقاط من المتجر. يُحتفظ بما لدى العملاء إلى أن يُعاد التفعيل.",
    "الكسب والإنفاق",
    "الإنفاق مقابل نقطة واحدة",
  ],
  bn: [
    "পেইড অর্ডারে গ্রাহকরা পয়েন্ট পান, আর চেকআউটে ও POS-এ সেই পয়েন্ট খরচ করেন।",
    "বন্ধ থাকলে: গ্রাহকরা কোনো পয়েন্ট পাবে না, খরচও করতে পারবে না, আর store-এর কোথাও পয়েন্ট দেখা যাবে না। গ্রাহকদের জমা পয়েন্ট রেখে দেওয়া হয়, আবার চালু করলে ফিরে আসে।",
    "পয়েন্ট পাওয়া ও খরচ",
    "এক পয়েন্টের জন্য খরচ",
  ],
  de: [
    "Kunden sammeln Punkte mit bezahlten Bestellungen und lösen sie an der Kasse und im Laden ein.",
    "Aus: Kunden sammeln keine Punkte und können keine einlösen, und Punkte sind überall ausgeblendet. Vorhandene Punkte bleiben erhalten, bis es wieder eingeschaltet wird.",
    "Sammeln und Einlösen",
    "Umsatz pro Punkt",
  ],
  es: [
    "Los clientes ganan puntos con los pedidos pagados y los gastan al pagar y en el punto de venta.",
    "Desactivado: los clientes no ganan puntos ni pueden gastarlos, y los puntos se ocultan en toda la tienda. Lo que ya tienen se conserva para cuando se vuelva a activar.",
    "Ganar y gastar",
    "Gasto por cada punto",
  ],
  fr: [
    "Les clients gagnent des points sur les commandes payées et les dépensent au paiement en ligne et en caisse.",
    "Désactivé : les clients ne gagnent aucun point et ne peuvent pas en dépenser, et les points sont masqués partout. Les soldes existants sont conservés jusqu’à la réactivation.",
    "Gagner et dépenser",
    "Dépense pour un point",
  ],
  ha: [
    "Abokan ciniki suna samun maki a kan odar da aka biya kuma suna kashe su a wurin biya da kuma a kanti.",
    "A kashe: abokan ciniki ba sa samun maki kuma ba za su iya kashe su ba, kuma ana ɓoye maki a ko'ina. Ana ajiye abin da suke da shi har sai an sake kunnawa.",
    "Samu da kashewa",
    "Kashewa don maki ɗaya",
  ],
  hi: [
    "ग्राहक भुगतान किए गए ऑर्डर पर पॉइंट कमाते हैं और उन्हें चेकआउट व काउंटर पर खर्च करते हैं।",
    "बंद: ग्राहक कोई पॉइंट नहीं कमाते और खर्च भी नहीं कर सकते, और पॉइंट हर जगह छिपे रहते हैं। ग्राहकों के पास जो है वह दोबारा चालू करने तक सुरक्षित रहता है।",
    "कमाना और खर्च करना",
    "एक पॉइंट के लिए खर्च",
  ],
  ig: [
    "Ndị ahịa na-enweta akara n'ọda a kwụrụ ụgwọ ma were ha kwụọ ụgwọ n'oge ịkwụ ụgwọ na n'ụlọ ahịa.",
    "Emechiri: ndị ahịa anaghị enweta akara, ha enweghịkwa ike iji ha, a na-ezokwa akara ebe niile. A na-edebe ihe ha nwere ruo mgbe a gbanyere ya ọzọ.",
    "Inweta na iji",
    "Mmefu maka otu akara",
  ],
  ja: [
    "お客様は支払い済みの注文でポイントを獲得し、チェックアウトや店頭で利用できます。",
    "オフ：お客様はポイントを獲得も利用もできず、ポイントはストア全体で非表示になります。保有ポイントは再びオンにするまで保持されます。",
    "獲得と利用",
    "1 ポイントあたりの購入額",
  ],
  nl: [
    "Klanten verdienen punten met betaalde bestellingen en besteden ze bij het afrekenen en aan de kassa.",
    "Uit: klanten verdienen geen punten en kunnen er geen besteden, en punten zijn overal verborgen. Wat klanten al hebben, blijft bewaard tot het weer wordt ingeschakeld.",
    "Verdienen en besteden",
    "Besteding per punt",
  ],
  sw: [
    "Wateja hupata pointi kwa oda zilizolipwa na kuzitumia wakati wa kulipa na dukani.",
    "Imezimwa: wateja hawapati pointi wala hawawezi kuzitumia, na pointi zinafichwa kila mahali. Pointi walizonazo zinahifadhiwa hadi itakapowashwa tena.",
    "Kupata na kutumia",
    "Matumizi kwa pointi moja",
  ],
  tr: [
    "Müşteriler ödenmiş siparişlerden puan kazanır ve bunları ödemede ve kasada harcar.",
    "Kapalı: müşteriler puan kazanmaz ve harcayamaz, puanlar mağazanın her yerinde gizlenir. Müşterilerin mevcut puanları yeniden açılana kadar saklanır.",
    "Kazanma ve harcama",
    "Bir puan için harcama",
  ],
  xh: [
    "Abathengi bafumana amanqaku kwii-odolo ezihlawulweyo baze bawasebenzise xa behlawula nasevenkileni.",
    "Icimile: abathengi abafumani manqaku kwaye abanakuwasebenzisa, kwaye amanqaku afihliwe kuyo yonke indawo. Oko sele benako kuyagcinwa de kuvulwe kwakhona.",
    "Ukufumana nokusebenzisa",
    "Inkcitho yenqaku elinye",
  ],
  yo: [
    "Àwọn oníbàárà máa ń gba pọ́ìǹtì lórí àwọn àṣẹ tí wọ́n ti sanwó fún, wọ́n sì ń lò wọ́n nígbà ìsanwó àti ní kàǹtà.",
    "Pípa: àwọn oníbàárà kò ní gba pọ́ìǹtì kankan, wọn kò sì lè lò wọ́n, a sì fi pọ́ìǹtì pamọ́ níbi gbogbo. A ń pa ohun tí wọ́n ní mọ́ títí a ó fi tún un tàn.",
    "Gbígbà àti lílò",
    "Ìnáwó fún pọ́ìǹtì kan",
  ],
  zh: [
    "顾客通过已付款订单赚取积分，并可在结账和门店收银时使用。",
    "关闭：顾客不会获得积分，也无法使用积分，积分在整个商店中隐藏。顾客已有的积分会保留，重新开启后恢复。",
    "赚取与使用",
    "每 1 积分所需消费",
  ],
  zu: [
    "Amakhasimende athola amaphuzu kuma-oda akhokhelwe futhi awasebenzise lapho ekhokha nasesitolo.",
    "Kucimile: amakhasimende awatholi maphuzu futhi awakwazi ukuwasebenzisa, futhi amaphuzu afihliwe yonke indawo. Lokho asenakho kuyagcinwa kuze kuvulwe futhi.",
    "Ukuthola nokusebenzisa",
    "Okusetshenziswayo ngephuzu elilodwa",
  ],
};

/** `loyaltyRedeemEnabled` → `redeemEnabled`. */
const renamed = (key) => key.charAt(7).toLowerCase() + key.slice(8);

for (const locale of LOCALES) {
  const values = T[locale];
  if (!values || values.length !== NEW.length) throw new Error(`${locale}: expected ${NEW.length} strings`);
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  const settings = document.admin.settings;
  const orders = settings.orders;
  if (settings.loyalty) throw new Error(`${locale}: admin.settings.loyalty already exists`);
  if (typeof orders.loyaltyHeading !== "string") throw new Error(`${locale}: no orders.loyaltyHeading`);

  const loyalty = { title: orders.loyaltyHeading };
  NEW.forEach((name, index) => {
    if (messageContract(T.en[index]) !== messageContract(values[index])) {
      throw new Error(`${locale} ${name} changes the message's arguments: ${values[index]}`);
    }
    loyalty[name] = values[index];
  });
  delete orders.loyaltyHeading;
  for (const key of Object.keys(orders)) {
    if (!key.startsWith("loyalty")) continue;
    loyalty[renamed(key)] = orders[key];
    delete orders[key];
  }

  // Rebuilt in order so the new block sits right after `orders`.
  const next = {};
  for (const [key, value] of Object.entries(settings)) {
    next[key] = value;
    if (key === "orders") next.loyalty = loyalty;
  }
  document.admin.settings = next;
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}: ${Object.keys(loyalty).length} keys`);
}
