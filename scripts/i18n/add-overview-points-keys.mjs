import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the account overview's "points about to expire" row, in all 18
 * locales (`account.overview.*`, beside the keys the card already has).
 *
 * Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n" shape as the
 * other add-*-keys scripts, so each file's diff is just the new keys. Every
 * translation must carry the English message's arguments exactly (checked).
 * Run once: `node scripts/i18n/add-overview-points-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];
const PREFIX = "account.overview.";

const T = {
  en: {
    pointsOverline: "Points ending soon",
    pointsExpiringTitle: "{points} points expire on {date}",
    pointsExpiringMeta: "Use them at checkout before they run out",
    seePoints: "See points",
  },
  af: {
    pointsOverline: "Punte verval binnekort",
    pointsExpiringTitle: "{points} punte verval op {date}",
    pointsExpiringMeta: "Gebruik hulle by die betaalpunt voordat hulle opraak",
    seePoints: "Sien punte",
  },
  ar: {
    pointsOverline: "نقاط تنتهي قريبًا",
    pointsExpiringTitle: "تنتهي صلاحية {points} نقطة في {date}",
    pointsExpiringMeta: "استخدمها عند إتمام الشراء قبل أن تنتهي",
    seePoints: "عرض النقاط",
  },
  bn: {
    pointsOverline: "পয়েন্টের মেয়াদ শীঘ্রই শেষ",
    pointsExpiringTitle: "{points} পয়েন্টের মেয়াদ {date} তারিখে শেষ হবে",
    pointsExpiringMeta: "শেষ হওয়ার আগে চেকআউটে ব্যবহার করুন",
    seePoints: "পয়েন্ট দেখুন",
  },
  de: {
    pointsOverline: "Punkte verfallen bald",
    pointsExpiringTitle: "{points} Punkte verfallen am {date}",
    pointsExpiringMeta: "Setzen Sie sie an der Kasse ein, bevor sie ablaufen",
    seePoints: "Punkte ansehen",
  },
  es: {
    pointsOverline: "Puntos a punto de caducar",
    pointsExpiringTitle: "{points} puntos caducan el {date}",
    pointsExpiringMeta: "Úsalos al pagar antes de que caduquen",
    seePoints: "Ver puntos",
  },
  fr: {
    pointsOverline: "Points qui expirent bientôt",
    pointsExpiringTitle: "{points} points expirent le {date}",
    pointsExpiringMeta: "Utilisez-les au moment de payer avant qu'ils n'expirent",
    seePoints: "Voir les points",
  },
  ha: {
    pointsOverline: "Maki suna kusa ƙarewa",
    pointsExpiringTitle: "Maki {points} suna ƙarewa a {date}",
    pointsExpiringMeta: "Yi amfani da su lokacin biyan kuɗi kafin su ƙare",
    seePoints: "Duba maki",
  },
  hi: {
    pointsOverline: "पॉइंट जल्द समाप्त होंगे",
    pointsExpiringTitle: "{points} पॉइंट {date} को समाप्त हो जाएँगे",
    pointsExpiringMeta: "समाप्त होने से पहले चेकआउट पर इनका इस्तेमाल करें",
    seePoints: "पॉइंट देखें",
  },
  ig: {
    pointsOverline: "Akara na-agwụ n'oge na-adịghị anya",
    pointsExpiringTitle: "Akara {points} ga-agwụ na {date}",
    pointsExpiringMeta: "Jiri ha mgbe ị na-akwụ ụgwọ tupu ha agwụ",
    seePoints: "Hụ akara",
  },
  ja: {
    pointsOverline: "まもなく失効するポイント",
    pointsExpiringTitle: "{points}ポイントが{date}に失効します",
    pointsExpiringMeta: "失効する前にお支払い時にご利用ください",
    seePoints: "ポイントを見る",
  },
  nl: {
    pointsOverline: "Punten vervallen binnenkort",
    pointsExpiringTitle: "{points} punten vervallen op {date}",
    pointsExpiringMeta: "Gebruik ze bij het afrekenen voordat ze vervallen",
    seePoints: "Punten bekijken",
  },
  sw: {
    pointsOverline: "Pointi zinakaribia kuisha",
    pointsExpiringTitle: "Pointi {points} zinaisha tarehe {date}",
    pointsExpiringMeta: "Zitumie wakati wa kulipa kabla hazijaisha",
    seePoints: "Angalia pointi",
  },
  tr: {
    pointsOverline: "Süresi dolmak üzere olan puanlar",
    pointsExpiringTitle: "{points} puanın süresi {date} tarihinde doluyor",
    pointsExpiringMeta: "Süresi dolmadan önce ödeme sırasında kullanın",
    seePoints: "Puanları gör",
  },
  xh: {
    pointsOverline: "Amanqaku aza kuphela kungekudala",
    pointsExpiringTitle: "Amanqaku {points} aphelelwa lixesha: {date}",
    pointsExpiringMeta: "Awasebenzise xa uhlawula phambi kokuba aphele",
    seePoints: "Jonga amanqaku",
  },
  yo: {
    pointsOverline: "Àwọn pọ́ìǹtì tó fẹ́ parí",
    pointsExpiringTitle: "Pọ́ìǹtì {points} máa parí ní {date}",
    pointsExpiringMeta: "Lò wọ́n nígbà tí o bá ń sanwó kí wọ́n tó parí",
    seePoints: "Wo àwọn pọ́ìǹtì",
  },
  zh: {
    pointsOverline: "即将过期的积分",
    pointsExpiringTitle: "{points} 积分将于 {date} 过期",
    pointsExpiringMeta: "请在过期前于结账时使用",
    seePoints: "查看积分",
  },
  zu: {
    pointsOverline: "Amaphuzu aseduze nokuphela",
    pointsExpiringTitle: "Amaphuzu: {points} aphelelwa yisikhathi: {date}",
    pointsExpiringMeta: "Awasebenzise uma ukhokha ngaphambi kokuba aphele",
    seePoints: "Buka amaphuzu",
  },
};

for (const locale of LOCALES) {
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  for (const name of Object.keys(T.en)) {
    const value = T[locale]?.[name];
    if (!value) throw new Error(`Missing ${locale} translation for ${name}`);
    if (messageContract(T.en[name]) !== messageContract(value)) {
      throw new Error(`${locale} ${name} changes the message's arguments: ${value}`);
    }
    setMessage(document, PREFIX + name, value);
  }
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
