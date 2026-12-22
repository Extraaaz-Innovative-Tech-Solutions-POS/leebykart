import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the two loyalty rows on Settings → Notifications → Customers
 * (`admin.settings.notifications.events.customer.*`), in all 18 locales.
 *
 * Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n" shape as the
 * other add-*-keys scripts, so each file's diff is just the new keys. Every
 * translation must carry the English message's arguments exactly (checked).
 * Run once: `node scripts/i18n/add-notification-loyalty-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];
const PREFIX = "admin.settings.notifications.events.customer.";

const T = {
  en: {
    "loyaltyTier.title": "Loyalty level changes",
    "loyaltyTier.hint": "Moving up a level, or down one. Accounts only.",
    "loyaltyPoints.title": "Points about to expire",
    "loyaltyPoints.hint": "A reminder before points end. Accounts only.",
  },
  af: {
    "loyaltyTier.title": "Veranderinge in lojaliteitsvlak",
    "loyaltyTier.hint": "Een vlak op of af. Net vir rekeninge.",
    "loyaltyPoints.title": "Punte verval binnekort",
    "loyaltyPoints.hint": "'n Herinnering voordat punte verval. Net vir rekeninge.",
  },
  ar: {
    "loyaltyTier.title": "تغيّر مستوى الولاء",
    "loyaltyTier.hint": "الارتقاء إلى مستوى أعلى أو الهبوط إلى مستوى أدنى. للحسابات فقط.",
    "loyaltyPoints.title": "نقاط تنتهي قريبًا",
    "loyaltyPoints.hint": "تذكير قبل انتهاء صلاحية النقاط. للحسابات فقط.",
  },
  bn: {
    "loyaltyTier.title": "লয়্যালটি লেভেল বদল",
    "loyaltyTier.hint": "এক ধাপ উপরে ওঠা বা নিচে নামা। শুধু অ্যাকাউন্টের জন্য।",
    "loyaltyPoints.title": "পয়েন্টের মেয়াদ শীঘ্রই শেষ",
    "loyaltyPoints.hint": "পয়েন্টের মেয়াদ শেষ হওয়ার আগে একটি মনে করিয়ে দেওয়া বার্তা। শুধু অ্যাকাউন্টের জন্য।",
  },
  de: {
    "loyaltyTier.title": "Änderungen der Treuestufe",
    "loyaltyTier.hint": "Eine Stufe hinauf oder hinunter. Nur für Konten.",
    "loyaltyPoints.title": "Punkte verfallen bald",
    "loyaltyPoints.hint": "Eine Erinnerung, bevor Punkte verfallen. Nur für Konten.",
  },
  es: {
    "loyaltyTier.title": "Cambios de nivel de fidelidad",
    "loyaltyTier.hint": "Subir o bajar un nivel. Solo para cuentas.",
    "loyaltyPoints.title": "Puntos a punto de caducar",
    "loyaltyPoints.hint": "Un aviso antes de que caduquen los puntos. Solo para cuentas.",
  },
  fr: {
    "loyaltyTier.title": "Changements de niveau de fidélité",
    "loyaltyTier.hint": "Passage au niveau supérieur ou inférieur. Comptes uniquement.",
    "loyaltyPoints.title": "Points qui expirent bientôt",
    "loyaltyPoints.hint": "Un rappel avant l'expiration des points. Comptes uniquement.",
  },
  ha: {
    "loyaltyTier.title": "Canjin matakin aminci",
    "loyaltyTier.hint": "Hawa ko sauka mataki ɗaya. Asusu kawai.",
    "loyaltyPoints.title": "Maki suna kusa ƙarewa",
    "loyaltyPoints.hint": "Tunatarwa kafin maki su ƙare. Asusu kawai.",
  },
  hi: {
    "loyaltyTier.title": "लॉयल्टी स्तर में बदलाव",
    "loyaltyTier.hint": "एक स्तर ऊपर या नीचे जाना। केवल खातों के लिए।",
    "loyaltyPoints.title": "पॉइंट जल्द समाप्त होंगे",
    "loyaltyPoints.hint": "पॉइंट समाप्त होने से पहले एक रिमाइंडर। केवल खातों के लिए।",
  },
  ig: {
    "loyaltyTier.title": "Mgbanwe ọkwa iguzosi ike",
    "loyaltyTier.hint": "Ịrị elu ma ọ bụ ịda otu ọkwa. Naanị maka akaụntụ.",
    "loyaltyPoints.title": "Akara na-agwụ n'oge na-adịghị anya",
    "loyaltyPoints.hint": "Ihe ncheta tupu akara agwụ. Naanị maka akaụntụ.",
  },
  ja: {
    "loyaltyTier.title": "ロイヤルティランクの変更",
    "loyaltyTier.hint": "ランクが上がったとき、または下がったとき。アカウントのみ。",
    "loyaltyPoints.title": "まもなく失効するポイント",
    "loyaltyPoints.hint": "ポイントが失効する前のお知らせ。アカウントのみ。",
  },
  nl: {
    "loyaltyTier.title": "Wijzigingen in loyaliteitsniveau",
    "loyaltyTier.hint": "Een niveau omhoog of omlaag. Alleen voor accounts.",
    "loyaltyPoints.title": "Punten vervallen binnenkort",
    "loyaltyPoints.hint": "Een herinnering voordat punten vervallen. Alleen voor accounts.",
  },
  sw: {
    "loyaltyTier.title": "Mabadiliko ya kiwango cha uaminifu",
    "loyaltyTier.hint": "Kupanda au kushuka kiwango kimoja. Akaunti pekee.",
    "loyaltyPoints.title": "Pointi zinakaribia kuisha",
    "loyaltyPoints.hint": "Ukumbusho kabla pointi hazijaisha. Akaunti pekee.",
  },
  tr: {
    "loyaltyTier.title": "Sadakat seviyesi değişiklikleri",
    "loyaltyTier.hint": "Bir seviye yukarı veya aşağı. Yalnızca hesaplar için.",
    "loyaltyPoints.title": "Süresi dolmak üzere olan puanlar",
    "loyaltyPoints.hint": "Puanların süresi dolmadan önce bir hatırlatma. Yalnızca hesaplar için.",
  },
  xh: {
    "loyaltyTier.title": "Utshintsho kwinqanaba lokunyaniseka",
    "loyaltyTier.hint": "Ukunyuka okanye ukuhla inqanaba elinye. Ii-akhawunti kuphela.",
    "loyaltyPoints.title": "Amanqaku aza kuphela kungekudala",
    "loyaltyPoints.hint": "Isikhumbuzo phambi kokuba amanqaku aphele. Ii-akhawunti kuphela.",
  },
  yo: {
    "loyaltyTier.title": "Àyípadà ipele ìdúróṣinṣin",
    "loyaltyTier.hint": "Gígun ipele kan tàbí sísọ̀kalẹ̀ ipele kan. Fún àwọn àkọọ́lẹ̀ nìkan.",
    "loyaltyPoints.title": "Àwọn pọ́ìǹtì tó fẹ́ parí",
    "loyaltyPoints.hint": "Ìránnilétí kí àwọn pọ́ìǹtì tó parí. Fún àwọn àkọọ́lẹ̀ nìkan.",
  },
  zh: {
    "loyaltyTier.title": "会员等级变更",
    "loyaltyTier.hint": "升一级或降一级。仅限账户。",
    "loyaltyPoints.title": "即将过期的积分",
    "loyaltyPoints.hint": "积分过期前的提醒。仅限账户。",
  },
  zu: {
    "loyaltyTier.title": "Ushintsho lwezinga lokwethembeka",
    "loyaltyTier.hint": "Ukukhuphuka noma ukwehla ngezinga elilodwa. Ama-akhawunti kuphela.",
    "loyaltyPoints.title": "Amaphuzu aseduze nokuphela",
    "loyaltyPoints.hint": "Isikhumbuzo ngaphambi kokuba amaphuzu aphele. Ama-akhawunti kuphela.",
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
