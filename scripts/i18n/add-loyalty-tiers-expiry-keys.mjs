import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the words for loyalty tiers (a rolling window, thresholds, the extra
 * points a tier earns) and for points that expire, in all 18 locales.
 *
 * - ADMIN: the Order Settings card, under `admin.settings.orders.*`. These must
 *   exist in every locale (tests/settings-i18n.test.ts).
 * - STORE: the customer's Points page under `account.*`. Plain messages, except
 *   the two that count days and months, which are ICU plurals so "1 day" and
 *   "12 months" read right in every language; a translation may use the plural
 *   categories its language has, and must keep `other`.
 *
 * Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n" shape as the
 * other add-*-keys scripts, so each file's diff is just the new keys. Every
 * translation must carry the English message's arguments exactly (checked).
 * Run once: `node scripts/i18n/add-loyalty-tiers-expiry-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

const ADMIN_PREFIX = "admin.settings.orders.";
const STORE_PREFIX = "account.";

const EN = {
  admin: {
    loyaltyProgramHeading: "Loyalty tiers and expiry",
    loyaltyProgramDescription:
      "Who counts as Silver, Gold or Platinum, what each tier earns, and when points that are not used run out.",
    loyaltyTiersHeading: "Tiers",
    loyaltyTierWindowMonths: "Points that count toward a tier",
    loyaltyTierWindowMonthsHint:
      "A customer's tier comes from the points they earned in this period. Older points stop counting, so a tier is kept by shopping.",
    loyaltyTierWindowMonthsUnit: "months back",
    loyaltyTierRowHint:
      "Points to earn within that period to reach it, then the extra points it earns on every order (0 for none).",
    loyaltyTierPointsUnit: "points",
    loyaltyTierBonusUnit: "% more points",
    loyaltyExpiryHeading: "Expiry",
    loyaltyExpiryEnabled: "Let points expire",
    loyaltyExpiryEnabledHint:
      "Points granted from now on end after the time below. Points customers already hold keep no end date, and turning this off clears every end date.",
    loyaltyExpiryDays: "Points last",
    loyaltyExpiryDaysHint:
      "Counted from the day the points became spendable. Customers spend the ones that end first.",
    loyaltyExpiryDaysUnit: "days",
    loyaltyExpiryReminderDays: "Remind customers",
    loyaltyExpiryReminderDaysHint:
      "An email and a notification this long before points end. 0 for no reminder.",
    loyaltyExpiryReminderDaysUnit: "days before",
  },
  store: {
    pointsExpired: "Expired: not used in time",
    pointsExpiring: "{points} points expire on {date}.",
    pointsExpiringMore: "Then {points} on {date}.",
    pointsExpiryRule: "Points expire {days, plural, one {# day} other {# days}} after you earn them.",
    pointsTierTitle: "Your level",
    pointsTierNext: "{points} more points to reach {tier}.",
    pointsTierTop: "You're at the top level.",
    pointsTierWindow:
      "Counted from the points you earned in the last {months, plural, one {month} other {# months}}.",
    pointsTierBonus: "Your level earns {percent}% more points on every order.",
  },
};

const T = {
  af: {
    admin: {
      loyaltyProgramHeading: "Lojaliteitsvlakke en vervaldatum",
      loyaltyProgramDescription:
        "Wie as Silwer, Goud of Platinum tel, wat elke vlak verdien, en wanneer punte wat nie gebruik word nie verval.",
      loyaltyTiersHeading: "Vlakke",
      loyaltyTierWindowMonths: "Punte wat vir 'n vlak tel",
      loyaltyTierWindowMonthsHint:
        "'n Kliënt se vlak kom van die punte wat hulle in hierdie tydperk verdien het. Ouer punte tel nie meer nie, so 'n vlak word behou deur te koop.",
      loyaltyTierWindowMonthsUnit: "maande terug",
      loyaltyTierRowHint:
        "Punte om binne daardie tydperk te verdien om dit te bereik, dan die ekstra punte wat dit op elke bestelling verdien (0 vir geen).",
      loyaltyTierPointsUnit: "punte",
      loyaltyTierBonusUnit: "% meer punte",
      loyaltyExpiryHeading: "Vervaldatum",
      loyaltyExpiryEnabled: "Laat punte verval",
      loyaltyExpiryEnabledHint:
        "Punte wat van nou af toegeken word, verval ná die tyd hieronder. Punte wat kliënte reeds het, kry nie 'n einddatum nie, en as dit afgeskakel word, word elke einddatum uitgevee.",
      loyaltyExpiryDays: "Punte hou",
      loyaltyExpiryDaysHint:
        "Getel vanaf die dag toe die punte spandeerbaar geword het. Kliënte spandeer eers die punte wat die eerste verval.",
      loyaltyExpiryDaysUnit: "dae",
      loyaltyExpiryReminderDays: "Herinner kliënte",
      loyaltyExpiryReminderDaysHint:
        "'n E-pos en 'n kennisgewing so lank voordat punte verval. 0 vir geen herinnering.",
      loyaltyExpiryReminderDaysUnit: "dae vooraf",
    },
    store: {
      pointsExpired: "Verval: nie betyds gebruik nie",
      pointsExpiring: "{points} punte verval op {date}.",
      pointsExpiringMore: "Dan {points} op {date}.",
      pointsExpiryRule: "Punte verval {days, plural, one {# dag} other {# dae}} nadat jy dit verdien het.",
      pointsTierTitle: "Jou vlak",
      pointsTierNext: "Nog {points} punte om {tier} te bereik.",
      pointsTierTop: "Jy is op die hoogste vlak.",
      pointsTierWindow:
        "Bereken uit die punte wat jy die laaste {months, plural, one {maand} other {# maande}} verdien het.",
      pointsTierBonus: "Jou vlak verdien {percent}% meer punte op elke bestelling.",
    },
  },
  ar: {
    admin: {
      loyaltyProgramHeading: "مستويات الولاء وانتهاء الصلاحية",
      loyaltyProgramDescription:
        "من يُحتسب فضيًا أو ذهبيًا أو بلاتينيًا، وما يكسبه كل مستوى، ومتى تنتهي النقاط غير المستخدمة.",
      loyaltyTiersHeading: "المستويات",
      loyaltyTierWindowMonths: "النقاط المحتسبة للمستوى",
      loyaltyTierWindowMonthsHint:
        "يعتمد مستوى العميل على النقاط التي كسبها خلال هذه الفترة. النقاط الأقدم لا تُحتسب، لذا يُحافظ على المستوى بالتسوق.",
      loyaltyTierWindowMonthsUnit: "أشهر إلى الوراء",
      loyaltyTierRowHint:
        "النقاط المطلوب كسبها خلال تلك الفترة للوصول إليه، ثم النقاط الإضافية التي يكسبها في كل طلب (0 لعدم وجود إضافة).",
      loyaltyTierPointsUnit: "نقطة",
      loyaltyTierBonusUnit: "% نقاط إضافية",
      loyaltyExpiryHeading: "انتهاء الصلاحية",
      loyaltyExpiryEnabled: "السماح بانتهاء صلاحية النقاط",
      loyaltyExpiryEnabledHint:
        "النقاط الممنوحة من الآن فصاعدًا تنتهي بعد المدة أدناه. النقاط التي يملكها العملاء بالفعل لا يكون لها تاريخ انتهاء، وإيقاف هذا الخيار يمحو كل تواريخ الانتهاء.",
      loyaltyExpiryDays: "مدة صلاحية النقاط",
      loyaltyExpiryDaysHint:
        "تُحسب من اليوم الذي أصبحت فيه النقاط قابلة للإنفاق. ينفق العملاء أولًا النقاط التي تنتهي أولًا.",
      loyaltyExpiryDaysUnit: "يومًا",
      loyaltyExpiryReminderDays: "تذكير العملاء",
      loyaltyExpiryReminderDaysHint:
        "بريد إلكتروني وإشعار قبل انتهاء النقاط بهذه المدة. 0 لعدم إرسال تذكير.",
      loyaltyExpiryReminderDaysUnit: "أيام قبل الانتهاء",
    },
    store: {
      pointsExpired: "انتهت الصلاحية: لم تُستخدم في الوقت المناسب",
      pointsExpiring: "تنتهي صلاحية {points} نقطة في {date}.",
      pointsExpiringMore: "ثم {points} نقطة في {date}.",
      pointsExpiryRule:
        "تنتهي صلاحية النقاط بعد {days, plural, one {يوم واحد} two {يومين} few {# أيام} many {# يومًا} other {# يوم}} من كسبها.",
      pointsTierTitle: "مستواك",
      pointsTierNext: "تحتاج إلى {points} نقطة أخرى للوصول إلى المستوى {tier}.",
      pointsTierTop: "أنت في أعلى مستوى.",
      pointsTierWindow:
        "تُحتسب من النقاط التي كسبتها خلال {months, plural, one {الشهر الماضي} two {الشهرين الماضيين} few {الأشهر الـ # الماضية} many {الأشهر الـ # الماضية} other {الأشهر الـ # الماضية}}.",
      pointsTierBonus: "يكسب مستواك {percent}% نقاطًا إضافية على كل طلب.",
    },
  },
  bn: {
    admin: {
      loyaltyProgramHeading: "লয়্যালটি লেভেল ও মেয়াদ",
      loyaltyProgramDescription:
        "কে সিলভার, গোল্ড বা প্লাটিনাম গণ্য হবে, প্রতিটি লেভেল কী পাবে, আর ব্যবহার না করা পয়েন্টের মেয়াদ কখন শেষ হবে।",
      loyaltyTiersHeading: "লেভেল",
      loyaltyTierWindowMonths: "লেভেলের জন্য গণনার পয়েন্ট",
      loyaltyTierWindowMonthsHint:
        "গ্রাহকের লেভেল ঠিক হয় এই সময়ে অর্জিত পয়েন্ট থেকে। পুরোনো পয়েন্ট আর গণনায় আসে না, তাই কেনাকাটা করেই লেভেল ধরে রাখতে হয়।",
      loyaltyTierWindowMonthsUnit: "মাস আগে পর্যন্ত",
      loyaltyTierRowHint:
        "ওই সময়ের মধ্যে লেভেলে পৌঁছাতে যত পয়েন্ট অর্জন করতে হবে, তারপর প্রতিটি অর্ডারে লেভেলটি যত বাড়তি পয়েন্ট দেয় (না দিলে 0)।",
      loyaltyTierPointsUnit: "পয়েন্ট",
      loyaltyTierBonusUnit: "% বাড়তি পয়েন্ট",
      loyaltyExpiryHeading: "মেয়াদ",
      loyaltyExpiryEnabled: "পয়েন্টের মেয়াদ শেষ হতে দিন",
      loyaltyExpiryEnabledHint:
        "এখন থেকে দেওয়া পয়েন্ট নিচের সময় পরে শেষ হবে। গ্রাহকের কাছে আগে থেকে থাকা পয়েন্টের কোনো শেষ তারিখ থাকবে না, আর এটি বন্ধ করলে সব শেষ তারিখ মুছে যাবে।",
      loyaltyExpiryDays: "পয়েন্ট থাকবে",
      loyaltyExpiryDaysHint:
        "পয়েন্ট ব্যবহারযোগ্য হওয়ার দিন থেকে গোনা হয়। গ্রাহক আগে শেষ হওয়া পয়েন্টই আগে খরচ করেন।",
      loyaltyExpiryDaysUnit: "দিন",
      loyaltyExpiryReminderDays: "গ্রাহককে মনে করিয়ে দিন",
      loyaltyExpiryReminderDaysHint:
        "পয়েন্ট শেষ হওয়ার এতদিন আগে একটি ইমেইল ও নোটিফিকেশন যায়। মনে করিয়ে না দিতে চাইলে 0।",
      loyaltyExpiryReminderDaysUnit: "দিন আগে",
    },
    store: {
      pointsExpired: "মেয়াদ শেষ: সময়মতো ব্যবহার করা হয়নি",
      pointsExpiring: "{points} পয়েন্টের মেয়াদ {date} তারিখে শেষ হবে।",
      pointsExpiringMore: "এরপর {date} তারিখে {points} পয়েন্ট।",
      pointsExpiryRule: "অর্জনের {days, plural, one {# দিন} other {# দিন}} পরে পয়েন্টের মেয়াদ শেষ হয়।",
      pointsTierTitle: "আপনার লেভেল",
      pointsTierNext: "{tier} লেভেলে পৌঁছাতে আর {points} পয়েন্ট দরকার।",
      pointsTierTop: "আপনি সর্বোচ্চ লেভেলে আছেন।",
      pointsTierWindow:
        "গত {months, plural, one {মাসে} other {# মাসে}} অর্জিত পয়েন্ট থেকে গণনা করা হয়।",
      pointsTierBonus: "আপনার লেভেলে প্রতিটি অর্ডারে {percent}% বেশি পয়েন্ট পাওয়া যায়।",
    },
  },
  de: {
    admin: {
      loyaltyProgramHeading: "Treuestufen und Verfall",
      loyaltyProgramDescription:
        "Wer als Silber, Gold oder Platin gilt, was jede Stufe einbringt und wann nicht genutzte Punkte verfallen.",
      loyaltyTiersHeading: "Stufen",
      loyaltyTierWindowMonths: "Punkte, die für eine Stufe zählen",
      loyaltyTierWindowMonthsHint:
        "Die Stufe eines Kunden richtet sich nach den Punkten, die er in diesem Zeitraum gesammelt hat. Ältere Punkte zählen nicht mehr, eine Stufe wird also durch Einkaufen gehalten.",
      loyaltyTierWindowMonthsUnit: "Monate zurück",
      loyaltyTierRowHint:
        "Punkte, die in diesem Zeitraum zum Erreichen gesammelt werden müssen, dann die zusätzlichen Punkte, die die Stufe bei jeder Bestellung bringt (0 für keine).",
      loyaltyTierPointsUnit: "Punkte",
      loyaltyTierBonusUnit: "% mehr Punkte",
      loyaltyExpiryHeading: "Verfall",
      loyaltyExpiryEnabled: "Punkte verfallen lassen",
      loyaltyExpiryEnabledHint:
        "Punkte, die ab jetzt vergeben werden, laufen nach der Zeit unten ab. Punkte, die Kunden schon haben, behalten kein Ablaufdatum; beim Ausschalten werden alle Ablaufdaten gelöscht.",
      loyaltyExpiryDays: "Punkte gelten",
      loyaltyExpiryDaysHint:
        "Gerechnet ab dem Tag, an dem die Punkte einlösbar wurden. Kunden lösen zuerst die Punkte ein, die als Erste ablaufen.",
      loyaltyExpiryDaysUnit: "Tage",
      loyaltyExpiryReminderDays: "Kunden erinnern",
      loyaltyExpiryReminderDaysHint:
        "Eine E-Mail und eine Benachrichtigung so lange vor dem Ablauf der Punkte. 0 für keine Erinnerung.",
      loyaltyExpiryReminderDaysUnit: "Tage vorher",
    },
    store: {
      pointsExpired: "Verfallen: nicht rechtzeitig genutzt",
      pointsExpiring: "{points} Punkte verfallen am {date}.",
      pointsExpiringMore: "Danach {points} am {date}.",
      pointsExpiryRule: "Punkte verfallen {days, plural, one {# Tag} other {# Tage}} nach dem Sammeln.",
      pointsTierTitle: "Ihre Stufe",
      pointsTierNext: "Noch {points} Punkte bis zur Stufe {tier}.",
      pointsTierTop: "Sie haben die höchste Stufe erreicht.",
      pointsTierWindow:
        "Berechnet aus den Punkten, die Sie in {months, plural, one {dem letzten Monat} other {den letzten # Monaten}} gesammelt haben.",
      pointsTierBonus: "Ihre Stufe bringt {percent} % mehr Punkte bei jeder Bestellung.",
    },
  },
  es: {
    admin: {
      loyaltyProgramHeading: "Niveles de fidelidad y caducidad",
      loyaltyProgramDescription:
        "Quién cuenta como Plata, Oro o Platino, qué gana cada nivel y cuándo caducan los puntos que no se usan.",
      loyaltyTiersHeading: "Niveles",
      loyaltyTierWindowMonths: "Puntos que cuentan para un nivel",
      loyaltyTierWindowMonthsHint:
        "El nivel de un cliente sale de los puntos que ganó en este periodo. Los puntos más antiguos dejan de contar, así que el nivel se mantiene comprando.",
      loyaltyTierWindowMonthsUnit: "meses atrás",
      loyaltyTierRowHint:
        "Puntos que hay que ganar en ese periodo para alcanzarlo y, después, los puntos extra que gana en cada pedido (0 para ninguno).",
      loyaltyTierPointsUnit: "puntos",
      loyaltyTierBonusUnit: "% más puntos",
      loyaltyExpiryHeading: "Caducidad",
      loyaltyExpiryEnabled: "Dejar que los puntos caduquen",
      loyaltyExpiryEnabledHint:
        "Los puntos que se concedan desde ahora terminan pasado el tiempo indicado. Los puntos que los clientes ya tienen no llevan fecha de fin, y al desactivar esto se borran todas las fechas de fin.",
      loyaltyExpiryDays: "Duración de los puntos",
      loyaltyExpiryDaysHint:
        "Se cuenta desde el día en que los puntos se pudieron gastar. Los clientes gastan primero los que terminan antes.",
      loyaltyExpiryDaysUnit: "días",
      loyaltyExpiryReminderDays: "Avisar a los clientes",
      loyaltyExpiryReminderDaysHint:
        "Un correo y una notificación con esta antelación a que terminen los puntos. 0 para no avisar.",
      loyaltyExpiryReminderDaysUnit: "días antes",
    },
    store: {
      pointsExpired: "Caducados: no se usaron a tiempo",
      pointsExpiring: "{points} puntos caducan el {date}.",
      pointsExpiringMore: "Después, {points} el {date}.",
      pointsExpiryRule:
        "Los puntos caducan {days, plural, one {# día} other {# días}} después de ganarlos.",
      pointsTierTitle: "Tu nivel",
      pointsTierNext: "Te faltan {points} puntos para llegar a {tier}.",
      pointsTierTop: "Estás en el nivel más alto.",
      pointsTierWindow:
        "Se calcula con los puntos que ganaste {months, plural, one {el último mes} other {en los últimos # meses}}.",
      pointsTierBonus: "Tu nivel gana un {percent}% más de puntos en cada pedido.",
    },
  },
  fr: {
    admin: {
      loyaltyProgramHeading: "Niveaux de fidélité et expiration",
      loyaltyProgramDescription:
        "Qui compte comme Argent, Or ou Platine, ce que gagne chaque niveau et quand les points non utilisés expirent.",
      loyaltyTiersHeading: "Niveaux",
      loyaltyTierWindowMonths: "Points qui comptent pour un niveau",
      loyaltyTierWindowMonthsHint:
        "Le niveau d'un client vient des points gagnés sur cette période. Les points plus anciens ne comptent plus : un niveau se garde en achetant.",
      loyaltyTierWindowMonthsUnit: "mois en arrière",
      loyaltyTierRowHint:
        "Points à gagner sur cette période pour l'atteindre, puis les points supplémentaires qu'il rapporte à chaque commande (0 pour aucun).",
      loyaltyTierPointsUnit: "points",
      loyaltyTierBonusUnit: "% de points en plus",
      loyaltyExpiryHeading: "Expiration",
      loyaltyExpiryEnabled: "Laisser les points expirer",
      loyaltyExpiryEnabledHint:
        "Les points accordés à partir de maintenant se terminent après la durée ci-dessous. Les points que les clients ont déjà n'ont pas de date de fin, et désactiver l'option efface toutes les dates de fin.",
      loyaltyExpiryDays: "Durée de validité des points",
      loyaltyExpiryDaysHint:
        "Comptée à partir du jour où les points sont devenus utilisables. Les clients dépensent d'abord ceux qui se terminent en premier.",
      loyaltyExpiryDaysUnit: "jours",
      loyaltyExpiryReminderDays: "Prévenir les clients",
      loyaltyExpiryReminderDaysHint:
        "Un e-mail et une notification cette durée avant la fin des points. 0 pour aucun rappel.",
      loyaltyExpiryReminderDaysUnit: "jours avant",
    },
    store: {
      pointsExpired: "Expirés : non utilisés à temps",
      pointsExpiring: "{points} points expirent le {date}.",
      pointsExpiringMore: "Puis {points} le {date}.",
      pointsExpiryRule:
        "Les points expirent {days, plural, one {# jour} other {# jours}} après leur obtention.",
      pointsTierTitle: "Votre niveau",
      pointsTierNext: "Encore {points} points pour atteindre le niveau {tier}.",
      pointsTierTop: "Vous êtes au niveau le plus élevé.",
      pointsTierWindow:
        "Calculé à partir des points gagnés {months, plural, one {le mois dernier} other {au cours des # derniers mois}}.",
      pointsTierBonus: "Votre niveau rapporte {percent} % de points en plus à chaque commande.",
    },
  },
  ha: {
    admin: {
      loyaltyProgramHeading: "Matakan aminci da ƙarewar maki",
      loyaltyProgramDescription:
        "Wanda ake ɗauka a matsayin Silver, Gold ko Platinum, abin da kowane mataki yake samu, da lokacin da makin da ba a yi amfani da su ba suke ƙarewa.",
      loyaltyTiersHeading: "Matakai",
      loyaltyTierWindowMonths: "Makin da ake ƙidayawa don mataki",
      loyaltyTierWindowMonthsHint:
        "Matakin abokin ciniki yana fitowa ne daga makin da ya samu a wannan lokaci. Tsofaffin maki ba a ƙidayawa, don haka ana riƙe mataki ta hanyar saye.",
      loyaltyTierWindowMonthsUnit: "watanni baya",
      loyaltyTierRowHint:
        "Makin da za a samu a cikin wannan lokaci don kai wa gare shi, sannan ƙarin makin da yake samu a kowane oda (0 idan babu).",
      loyaltyTierPointsUnit: "maki",
      loyaltyTierBonusUnit: "% ƙarin maki",
      loyaltyExpiryHeading: "Ƙarewa",
      loyaltyExpiryEnabled: "A bar maki su ƙare",
      loyaltyExpiryEnabledHint:
        "Makin da ake bayarwa daga yanzu suna ƙarewa bayan lokacin da ke ƙasa. Makin da abokan ciniki suke da su tuni ba su da ranar ƙarewa, kuma kashe wannan yana share dukkan ranakun ƙarewa.",
      loyaltyExpiryDays: "Maki suna ɗorewa",
      loyaltyExpiryDaysHint:
        "Ana ƙidaya daga ranar da makin suka zama masu amfani. Abokan ciniki suna fara kashe waɗanda suke ƙarewa da wuri.",
      loyaltyExpiryDaysUnit: "kwanaki",
      loyaltyExpiryReminderDays: "Tuna wa abokan ciniki",
      loyaltyExpiryReminderDaysHint:
        "Imel da sanarwa kafin makin su ƙare da wannan lokaci. 0 idan ba a so a tuna.",
      loyaltyExpiryReminderDaysUnit: "kwanaki kafin",
    },
    store: {
      pointsExpired: "Sun ƙare: ba a yi amfani da su cikin lokaci ba",
      pointsExpiring: "Maki {points} suna ƙarewa a {date}.",
      pointsExpiringMore: "Sannan {points} a {date}.",
      pointsExpiryRule: "Maki suna ƙarewa {days, plural, one {kwana #} other {kwanaki #}} bayan kun samu su.",
      pointsTierTitle: "Matakin ku",
      pointsTierNext: "Saura maki {points} don kai wa {tier}.",
      pointsTierTop: "Kuna a mataki mafi girma.",
      pointsTierWindow:
        "An ƙidaya daga makin da kuka samu a {months, plural, one {watan da ya gabata} other {watanni # da suka gabata}}.",
      pointsTierBonus: "Matakin ku yana samun ƙarin maki {percent}% a kowane oda.",
    },
  },
  hi: {
    admin: {
      loyaltyProgramHeading: "लॉयल्टी स्तर और एक्सपायरी",
      loyaltyProgramDescription:
        "कौन सिल्वर, गोल्ड या प्लैटिनम गिना जाएगा, हर स्तर को क्या मिलेगा, और बिना इस्तेमाल हुए पॉइंट कब समाप्त होंगे।",
      loyaltyTiersHeading: "स्तर",
      loyaltyTierWindowMonths: "स्तर के लिए गिने जाने वाले पॉइंट",
      loyaltyTierWindowMonthsHint:
        "ग्राहक का स्तर इस अवधि में कमाए पॉइंट से तय होता है। पुराने पॉइंट गिनती में नहीं आते, इसलिए स्तर खरीदारी करते रहने से बना रहता है।",
      loyaltyTierWindowMonthsUnit: "महीने पीछे तक",
      loyaltyTierRowHint:
        "उस अवधि में स्तर तक पहुँचने के लिए कमाने वाले पॉइंट, फिर हर ऑर्डर पर वह स्तर जितने अतिरिक्त पॉइंट देता है (न देने पर 0)।",
      loyaltyTierPointsUnit: "पॉइंट",
      loyaltyTierBonusUnit: "% अधिक पॉइंट",
      loyaltyExpiryHeading: "एक्सपायरी",
      loyaltyExpiryEnabled: "पॉइंट की मियाद खत्म होने दें",
      loyaltyExpiryEnabledHint:
        "अब से दिए गए पॉइंट नीचे दी गई अवधि के बाद समाप्त होंगे। ग्राहकों के पास पहले से मौजूद पॉइंट की कोई अंतिम तारीख नहीं होगी, और इसे बंद करने पर सभी अंतिम तारीखें हट जाएँगी।",
      loyaltyExpiryDays: "पॉइंट कितने समय चलते हैं",
      loyaltyExpiryDaysHint:
        "पॉइंट इस्तेमाल लायक होने के दिन से गिना जाता है। ग्राहक पहले वही पॉइंट खर्च करते हैं जो पहले समाप्त होते हैं।",
      loyaltyExpiryDaysUnit: "दिन",
      loyaltyExpiryReminderDays: "ग्राहकों को याद दिलाएँ",
      loyaltyExpiryReminderDaysHint:
        "पॉइंट समाप्त होने से इतने समय पहले एक ईमेल और नोटिफ़िकेशन जाता है। याद न दिलाने के लिए 0।",
      loyaltyExpiryReminderDaysUnit: "दिन पहले",
    },
    store: {
      pointsExpired: "समाप्त: समय पर इस्तेमाल नहीं हुए",
      pointsExpiring: "{points} पॉइंट {date} को समाप्त हो जाएँगे।",
      pointsExpiringMore: "फिर {date} को {points}।",
      pointsExpiryRule: "पॉइंट कमाने के {days, plural, one {# दिन} other {# दिन}} बाद समाप्त हो जाते हैं।",
      pointsTierTitle: "आपका स्तर",
      pointsTierNext: "{tier} तक पहुँचने के लिए {points} और पॉइंट चाहिए।",
      pointsTierTop: "आप सबसे ऊँचे स्तर पर हैं।",
      pointsTierWindow:
        "पिछले {months, plural, one {महीने} other {# महीनों}} में कमाए गए पॉइंट से गिना जाता है।",
      pointsTierBonus: "आपका स्तर हर ऑर्डर पर {percent}% ज़्यादा पॉइंट देता है।",
    },
  },
  ig: {
    admin: {
      loyaltyProgramHeading: "Ọkwa iguzosi ike na njedebe nke akara",
      loyaltyProgramDescription:
        "Onye a na-agụ dị ka Silver, Gold ma ọ bụ Platinum, ihe ọkwa ọ bụla na-enweta, na mgbe akara ndị a na-ejighị na-agwụ.",
      loyaltyTiersHeading: "Ọkwa",
      loyaltyTierWindowMonths: "Akara a na-agụ maka ọkwa",
      loyaltyTierWindowMonthsHint:
        "Ọkwa onye ahịa na-esite n'akara o nwetara n'oge a. Akara ndị ochie anaghị agụ ọzọ, ya mere a na-edobe ọkwa site n'ịzụta ihe.",
      loyaltyTierWindowMonthsUnit: "ọnwa gara aga",
      loyaltyTierRowHint:
        "Akara a ga-enweta n'ime oge ahụ iji ruo ya, mgbe ahụ akara ọzọ o na-enweta n'oda ọ bụla (0 ma ọ bụrụ na ọ nweghị).",
      loyaltyTierPointsUnit: "akara",
      loyaltyTierBonusUnit: "% akara ọzọ",
      loyaltyExpiryHeading: "Njedebe",
      loyaltyExpiryEnabled: "Kwe ka akara gwụ",
      loyaltyExpiryEnabledHint:
        "Akara a na-enye site ugbu a ga-agwụ mgbe oge dị n'okpuru gasịrị. Akara ndị ahịa nwere ugbu a enweghị ụbọchị njedebe, ịgbanyụ nke a ga-ehichapụkwa ụbọchị njedebe niile.",
      loyaltyExpiryDays: "Akara na-adịgide",
      loyaltyExpiryDaysHint:
        "A na-agụ site n'ụbọchị akara ahụ ghọrọ ndị enwere ike iji. Ndị ahịa na-ebu ụzọ ejiri ndị na-agwụ n'oge.",
      loyaltyExpiryDaysUnit: "ụbọchị",
      loyaltyExpiryReminderDays: "Chetara ndị ahịa",
      loyaltyExpiryReminderDaysHint:
        "Ozi email na ọkwa tupu akara agwụ n'oge a. 0 ma ọ bụrụ na ịchọghị ichetara.",
      loyaltyExpiryReminderDaysUnit: "ụbọchị tupu",
    },
    store: {
      pointsExpired: "Agwụla: ejighị ya n'oge",
      pointsExpiring: "Akara {points} ga-agwụ na {date}.",
      pointsExpiringMore: "Mgbe ahụ {points} na {date}.",
      pointsExpiryRule: "Akara na-agwụ {days, plural, one {# ụbọchị} other {# ụbọchị}} mgbe ị nwetara ha.",
      pointsTierTitle: "Ọkwa gị",
      pointsTierNext: "Akara {points} ọzọ iji ruo {tier}.",
      pointsTierTop: "I nọ n'ọkwa kacha elu.",
      pointsTierWindow:
        "A na-agbakọta ya site na akara ị nwetara n'ime {months, plural, one {ọnwa gara aga} other {ọnwa # gara aga}}.",
      pointsTierBonus: "Ọkwa gị na-enweta akara {percent}% ọzọ n'oda ọ bụla.",
    },
  },
  ja: {
    admin: {
      loyaltyProgramHeading: "ロイヤルティランクと有効期限",
      loyaltyProgramDescription:
        "シルバー・ゴールド・プラチナになる条件、各ランクの特典、使われなかったポイントがいつ失効するかを設定します。",
      loyaltyTiersHeading: "ランク",
      loyaltyTierWindowMonths: "ランクの対象になるポイント",
      loyaltyTierWindowMonthsHint:
        "お客様のランクは、この期間に獲得したポイントで決まります。それより前のポイントは対象外になるため、ランクは購入を続けることで維持されます。",
      loyaltyTierWindowMonthsUnit: "か月前まで",
      loyaltyTierRowHint:
        "その期間内にランクへ到達するために獲得するポイント数と、そのランクが注文ごとに追加で付与するポイント（なしは 0）。",
      loyaltyTierPointsUnit: "ポイント",
      loyaltyTierBonusUnit: "% 増",
      loyaltyExpiryHeading: "有効期限",
      loyaltyExpiryEnabled: "ポイントを失効させる",
      loyaltyExpiryEnabledHint:
        "今後付与するポイントは、下の期間が過ぎると失効します。すでにお客様が持っているポイントには期限がつかず、オフにすると設定済みの期限はすべて消えます。",
      loyaltyExpiryDays: "ポイントの有効期間",
      loyaltyExpiryDaysHint:
        "ポイントが使えるようになった日から数えます。お客様は先に期限が来るポイントから使います。",
      loyaltyExpiryDaysUnit: "日",
      loyaltyExpiryReminderDays: "お客様へのお知らせ",
      loyaltyExpiryReminderDaysHint:
        "ポイントが失効するこの日数前に、メールと通知でお知らせします。お知らせしない場合は 0。",
      loyaltyExpiryReminderDaysUnit: "日前",
    },
    store: {
      pointsExpired: "失効：期限内に使われませんでした",
      pointsExpiring: "{points}ポイントが{date}に失効します。",
      pointsExpiringMore: "その後、{date}に{points}ポイント。",
      pointsExpiryRule: "ポイントは獲得から{days, plural, other {#日}}で失効します。",
      pointsTierTitle: "現在のランク",
      pointsTierNext: "{tier}まであと{points}ポイントです。",
      pointsTierTop: "最高ランクです。",
      pointsTierWindow: "過去{months, plural, other {#か月}}に獲得したポイントで決まります。",
      pointsTierBonus: "このランクでは、注文のたびにポイントが{percent}%増えます。",
    },
  },
  nl: {
    admin: {
      loyaltyProgramHeading: "Loyaliteitsniveaus en vervaltermijn",
      loyaltyProgramDescription:
        "Wie als Zilver, Goud of Platina telt, wat elk niveau oplevert en wanneer ongebruikte punten vervallen.",
      loyaltyTiersHeading: "Niveaus",
      loyaltyTierWindowMonths: "Punten die meetellen voor een niveau",
      loyaltyTierWindowMonthsHint:
        "Het niveau van een klant komt uit de punten die hij of zij in deze periode heeft verdiend. Oudere punten tellen niet meer mee, dus een niveau houd je vast door te blijven kopen.",
      loyaltyTierWindowMonthsUnit: "maanden terug",
      loyaltyTierRowHint:
        "Punten die in die periode verdiend moeten worden om het te bereiken, en daarna de extra punten die het bij elke bestelling oplevert (0 voor geen).",
      loyaltyTierPointsUnit: "punten",
      loyaltyTierBonusUnit: "% extra punten",
      loyaltyExpiryHeading: "Vervaltermijn",
      loyaltyExpiryEnabled: "Punten laten vervallen",
      loyaltyExpiryEnabledHint:
        "Punten die vanaf nu worden toegekend, vervallen na de tijd hieronder. Punten die klanten al hebben, krijgen geen einddatum, en uitzetten wist alle einddata.",
      loyaltyExpiryDays: "Punten gelden",
      loyaltyExpiryDaysHint:
        "Geteld vanaf de dag waarop de punten besteedbaar werden. Klanten besteden eerst de punten die het eerst vervallen.",
      loyaltyExpiryDaysUnit: "dagen",
      loyaltyExpiryReminderDays: "Klanten herinneren",
      loyaltyExpiryReminderDaysHint:
        "Een e-mail en een melding zo lang voordat punten vervallen. 0 voor geen herinnering.",
      loyaltyExpiryReminderDaysUnit: "dagen van tevoren",
    },
    store: {
      pointsExpired: "Vervallen: niet op tijd gebruikt",
      pointsExpiring: "{points} punten vervallen op {date}.",
      pointsExpiringMore: "Daarna {points} op {date}.",
      pointsExpiryRule:
        "Punten vervallen {days, plural, one {# dag} other {# dagen}} nadat je ze hebt verdiend.",
      pointsTierTitle: "Jouw niveau",
      pointsTierNext: "Nog {points} punten tot {tier}.",
      pointsTierTop: "Je zit op het hoogste niveau.",
      pointsTierWindow:
        "Berekend uit de punten die je in {months, plural, one {de afgelopen maand} other {de afgelopen # maanden}} hebt verdiend.",
      pointsTierBonus: "Jouw niveau levert {percent}% extra punten op bij elke bestelling.",
    },
  },
  sw: {
    admin: {
      loyaltyProgramHeading: "Viwango vya uaminifu na kuisha muda",
      loyaltyProgramDescription:
        "Nani anahesabiwa Silver, Gold au Platinum, kila kiwango kinapata nini, na lini pointi ambazo hazijatumika huisha.",
      loyaltyTiersHeading: "Viwango",
      loyaltyTierWindowMonths: "Pointi zinazohesabiwa kwa kiwango",
      loyaltyTierWindowMonthsHint:
        "Kiwango cha mteja kinatokana na pointi alizopata katika kipindi hiki. Pointi za zamani hazihesabiwi tena, kwa hivyo kiwango hudumishwa kwa kununua.",
      loyaltyTierWindowMonthsUnit: "miezi nyuma",
      loyaltyTierRowHint:
        "Pointi za kupata ndani ya kipindi hicho ili kukifikia, kisha pointi za ziada kinachopata kwa kila oda (0 kama hakuna).",
      loyaltyTierPointsUnit: "pointi",
      loyaltyTierBonusUnit: "% pointi zaidi",
      loyaltyExpiryHeading: "Kuisha muda",
      loyaltyExpiryEnabled: "Ruhusu pointi ziishe muda",
      loyaltyExpiryEnabledHint:
        "Pointi zinazotolewa kuanzia sasa huisha baada ya muda ulio hapa chini. Pointi ambazo wateja tayari wanazo hazina tarehe ya mwisho, na kuzima hii hufuta tarehe zote za mwisho.",
      loyaltyExpiryDays: "Pointi hudumu",
      loyaltyExpiryDaysHint:
        "Huhesabiwa tangu siku pointi zilipoweza kutumika. Wateja hutumia kwanza zile zinazoisha mapema.",
      loyaltyExpiryDaysUnit: "siku",
      loyaltyExpiryReminderDays: "Kumbusha wateja",
      loyaltyExpiryReminderDaysHint:
        "Barua pepe na arifa kabla ya pointi kuisha kwa muda huu. 0 kama hutaki ukumbusho.",
      loyaltyExpiryReminderDaysUnit: "siku kabla",
    },
    store: {
      pointsExpired: "Zimeisha muda: hazikutumika kwa wakati",
      pointsExpiring: "Pointi {points} zinaisha tarehe {date}.",
      pointsExpiringMore: "Kisha {points} tarehe {date}.",
      pointsExpiryRule: "Pointi huisha baada ya {days, plural, one {siku #} other {siku #}} tangu uzipate.",
      pointsTierTitle: "Kiwango chako",
      pointsTierNext: "Pointi {points} zaidi ili kufikia {tier}.",
      pointsTierTop: "Uko kwenye kiwango cha juu zaidi.",
      pointsTierWindow:
        "Huhesabiwa kutokana na pointi ulizopata katika {months, plural, one {mwezi uliopita} other {miezi # iliyopita}}.",
      pointsTierBonus: "Kiwango chako kinapata pointi {percent}% zaidi kwa kila oda.",
    },
  },
  tr: {
    admin: {
      loyaltyProgramHeading: "Sadakat seviyeleri ve son kullanma",
      loyaltyProgramDescription:
        "Kimin Gümüş, Altın veya Platin sayılacağı, her seviyenin ne kazandırdığı ve kullanılmayan puanların ne zaman sona ereceği.",
      loyaltyTiersHeading: "Seviyeler",
      loyaltyTierWindowMonths: "Seviye için sayılan puanlar",
      loyaltyTierWindowMonthsHint:
        "Bir müşterinin seviyesi, bu dönemde kazandığı puanlardan belirlenir. Daha eski puanlar sayılmaz, bu yüzden seviye alışveriş yaparak korunur.",
      loyaltyTierWindowMonthsUnit: "ay öncesine kadar",
      loyaltyTierRowHint:
        "Seviyeye ulaşmak için bu dönemde kazanılması gereken puan ve ardından seviyenin her siparişte kazandırdığı ek puan (yoksa 0).",
      loyaltyTierPointsUnit: "puan",
      loyaltyTierBonusUnit: "% daha fazla puan",
      loyaltyExpiryHeading: "Son kullanma",
      loyaltyExpiryEnabled: "Puanların süresi dolsun",
      loyaltyExpiryEnabledHint:
        "Bundan sonra verilen puanlar aşağıdaki süre sonunda biter. Müşterilerin zaten sahip olduğu puanların bitiş tarihi olmaz; bunu kapatmak tüm bitiş tarihlerini siler.",
      loyaltyExpiryDays: "Puanların geçerlilik süresi",
      loyaltyExpiryDaysHint:
        "Puanların harcanabilir hale geldiği günden itibaren sayılır. Müşteriler önce daha erken bitenleri harcar.",
      loyaltyExpiryDaysUnit: "gün",
      loyaltyExpiryReminderDays: "Müşterileri hatırlat",
      loyaltyExpiryReminderDaysHint:
        "Puanlar bitmeden bu kadar önce bir e-posta ve bildirim gönderilir. Hatırlatma istemiyorsanız 0.",
      loyaltyExpiryReminderDaysUnit: "gün önce",
    },
    store: {
      pointsExpired: "Süresi doldu: zamanında kullanılmadı",
      pointsExpiring: "{points} puanın süresi {date} tarihinde doluyor.",
      pointsExpiringMore: "Ardından {date} tarihinde {points}.",
      pointsExpiryRule: "Puanlar kazanıldıktan {days, plural, one {# gün} other {# gün}} sonra sona erer.",
      pointsTierTitle: "Seviyeniz",
      pointsTierNext: "{tier} seviyesine ulaşmak için {points} puan daha gerekiyor.",
      pointsTierTop: "En yüksek seviyedesiniz.",
      pointsTierWindow:
        "Son {months, plural, one {bir ay} other {# ay}} içinde kazandığınız puanlardan hesaplanır.",
      pointsTierBonus: "Seviyeniz her siparişte %{percent} daha fazla puan kazandırır.",
    },
  },
  xh: {
    admin: {
      loyaltyProgramHeading: "Amanqanaba okunyaniseka kunye nokuphelelwa lixesha",
      loyaltyProgramDescription:
        "Ngubani obalwa njengeSilver, iGold okanye iPlatinum, yintoni ayifumanayo inqanaba ngalinye, kwaye amanqaku angasetyenziswanga aphelelwa nini lixesha.",
      loyaltyTiersHeading: "Amanqanaba",
      loyaltyTierWindowMonths: "Amanqaku abalwa kwinqanaba",
      loyaltyTierWindowMonthsHint:
        "Inqanaba lomthengi lisuka kumanqaku awafumeneyo kweli xesha. Amanqaku amadala awabalwa, ngoko inqanaba ligcinwa ngokuthenga.",
      loyaltyTierWindowMonthsUnit: "iinyanga ngasemva",
      loyaltyTierRowHint:
        "Amanqaku okufunyanwa kweli xesha ukulifikelela, emva koko amanqaku engeziweyo olifumana kuyo yonke i-odolo (0 xa kungekho).",
      loyaltyTierPointsUnit: "amanqaku",
      loyaltyTierBonusUnit: "% amanqaku engeziweyo",
      loyaltyExpiryHeading: "Ukuphelelwa lixesha",
      loyaltyExpiryEnabled: "Vumela amanqaku aphelelwe lixesha",
      loyaltyExpiryEnabledHint:
        "Amanqaku anikezelwa ukususela ngoku aphelelwa lixesha emva kwexesha elingezantsi. Amanqaku abathengi sele benawo awanalo usuku lokuphela, kwaye ukucima oku kucima onke amalanga okuphela.",
      loyaltyExpiryDays: "Amanqaku ahlala",
      loyaltyExpiryDaysHint:
        "Abalwa ukususela ngosuku amanqaku aqala ukusetyenziswa ngalo. Abathengi basebenzisa kuqala ngalawo aphela kwangoko.",
      loyaltyExpiryDaysUnit: "iintsuku",
      loyaltyExpiryReminderDays: "Khumbuza abathengi",
      loyaltyExpiryReminderDaysHint:
        "I-imeyile kunye nesaziso ngaphambi kokuba amanqaku aphele ngeli xesha. 0 ukuba akukho khumbuzo.",
      loyaltyExpiryReminderDaysUnit: "iintsuku ngaphambili",
    },
    store: {
      pointsExpired: "Aphelile: awasetyenziswanga ngexesha",
      pointsExpiring: "Amanqaku {points} aphelelwa lixesha: {date}.",
      pointsExpiringMore: "Emva koko {points}: {date}.",
      pointsExpiryRule:
        "Amanqaku aphelelwa lixesha {days, plural, one {usuku #} other {iintsuku #}} emva kokuwafumana.",
      pointsTierTitle: "Inqanaba lakho",
      pointsTierNext: "Amanqaku angaphezulu: {points} ukufikelela kwinqanaba: {tier}.",
      pointsTierTop: "Ukwinqanaba eliphezulu.",
      pointsTierWindow:
        "Libalwa ngamanqaku owawafumene kwiinyanga ezidlulileyo: {months, plural, one {# inyanga} other {# iinyanga}}.",
      pointsTierBonus: "Inqanaba lakho lifumana amanqaku engeziweyo ({percent}%) kuyo yonke i-odolo.",
    },
  },
  yo: {
    admin: {
      loyaltyProgramHeading: "Ipele ìdúróṣinṣin àti ìparí pọ́ìǹtì",
      loyaltyProgramDescription:
        "Ẹni tí a kà sí Silver, Gold tàbí Platinum, ohun tí ipele kọ̀ọ̀kan ń rí gbà, àti ìgbà tí àwọn pọ́ìǹtì tí a kò lò máa parí.",
      loyaltyTiersHeading: "Àwọn ipele",
      loyaltyTierWindowMonths: "Àwọn pọ́ìǹtì tí a ń kà fún ipele",
      loyaltyTierWindowMonthsHint:
        "Ipele oníbàárà wá láti inú àwọn pọ́ìǹtì tí ó jèrè ní àkókò yìí. A kò ka àwọn pọ́ìǹtì àtijọ́ mọ́, nítorí náà à ń pa ipele mọ́ nípa rírà.",
      loyaltyTierWindowMonthsUnit: "oṣù sẹ́yìn",
      loyaltyTierRowHint:
        "Àwọn pọ́ìǹtì tí a ó jèrè láàrin àkókò yẹn láti dé ọ̀dọ̀ rẹ̀, lẹ́yìn náà àwọn pọ́ìǹtì àfikún tí ó ń rí lórí oda kọ̀ọ̀kan (0 tí kò bá sí).",
      loyaltyTierPointsUnit: "pọ́ìǹtì",
      loyaltyTierBonusUnit: "% pọ́ìǹtì àfikún",
      loyaltyExpiryHeading: "Ìparí",
      loyaltyExpiryEnabled: "Jẹ́ kí pọ́ìǹtì parí",
      loyaltyExpiryEnabledHint:
        "Àwọn pọ́ìǹtì tí a fúnni láti ìsinsìnyí lọ yóò parí lẹ́yìn àkókò tó wà ní ìsàlẹ̀. Àwọn pọ́ìǹtì tí àwọn oníbàárà ti ní kò ní ọjọ́ ìparí, pípa èyí yóò sì pa gbogbo ọjọ́ ìparí rẹ́.",
      loyaltyExpiryDays: "Pọ́ìǹtì máa wà fún",
      loyaltyExpiryDaysHint:
        "A ń kà á láti ọjọ́ tí pọ́ìǹtì di ohun tí a lè lò. Àwọn oníbàárà máa kọ́kọ́ lo àwọn tó ń parí ṣáájú.",
      loyaltyExpiryDaysUnit: "ọjọ́",
      loyaltyExpiryReminderDays: "Rán àwọn oníbàárà létí",
      loyaltyExpiryReminderDaysHint:
        "Ímeèlì àti ìkìlọ̀ ṣáájú kí pọ́ìǹtì tó parí ní àkókò yìí. 0 tí kò bá sí ìránnilétí.",
      loyaltyExpiryReminderDaysUnit: "ọjọ́ ṣáájú",
    },
    store: {
      pointsExpired: "Ti parí: a kò lò ó ní àkókò",
      pointsExpiring: "Pọ́ìǹtì {points} máa parí ní {date}.",
      pointsExpiringMore: "Lẹ́yìn náà {points} ní {date}.",
      pointsExpiryRule:
        "Àwọn pọ́ìǹtì máa ń parí lẹ́yìn {days, plural, one {ọjọ́ #} other {ọjọ́ #}} tí o bá ti jèrè wọn.",
      pointsTierTitle: "Ipele rẹ",
      pointsTierNext: "Pọ́ìǹtì {points} sí i láti dé {tier}.",
      pointsTierTop: "O wà ní ipele tó ga jùlọ.",
      pointsTierWindow:
        "A ń ka a láti inú àwọn pọ́ìǹtì tí o jèrè ní {months, plural, one {oṣù tó kọjá} other {oṣù # tó kọjá}}.",
      pointsTierBonus: "Ipele rẹ ń jèrè pọ́ìǹtì {percent}% sí i lórí oda kọ̀ọ̀kan.",
    },
  },
  zh: {
    admin: {
      loyaltyProgramHeading: "会员等级与积分有效期",
      loyaltyProgramDescription: "谁算白银、黄金或铂金会员，每个等级有什么权益，以及未使用的积分何时过期。",
      loyaltyTiersHeading: "等级",
      loyaltyTierWindowMonths: "计入等级的积分",
      loyaltyTierWindowMonthsHint:
        "顾客的等级取决于他们在这段时间内获得的积分。更早的积分不再计入，因此需要持续消费才能保持等级。",
      loyaltyTierWindowMonthsUnit: "个月内",
      loyaltyTierRowHint: "在该时间内需要获得多少积分才能达到此等级，以及此等级每笔订单额外获得的积分（没有则填 0）。",
      loyaltyTierPointsUnit: "积分",
      loyaltyTierBonusUnit: "% 额外积分",
      loyaltyExpiryHeading: "有效期",
      loyaltyExpiryEnabled: "让积分过期",
      loyaltyExpiryEnabledHint:
        "从现在起发放的积分会在下面的时间后失效。顾客已有的积分没有截止日期，关闭此项会清除所有截止日期。",
      loyaltyExpiryDays: "积分有效期",
      loyaltyExpiryDaysHint: "从积分可使用的那天算起。顾客会先使用更早到期的积分。",
      loyaltyExpiryDaysUnit: "天",
      loyaltyExpiryReminderDays: "提醒顾客",
      loyaltyExpiryReminderDaysHint: "在积分到期前这么久发送一封邮件和一条通知。不提醒请填 0。",
      loyaltyExpiryReminderDaysUnit: "天前",
    },
    store: {
      pointsExpired: "已过期：未在期限内使用",
      pointsExpiring: "{points} 积分将于 {date} 过期。",
      pointsExpiringMore: "之后 {date} 还有 {points} 积分。",
      pointsExpiryRule: "积分在获得后 {days, plural, other {#}} 天过期。",
      pointsTierTitle: "你的等级",
      pointsTierNext: "再获得 {points} 积分即可升至{tier}。",
      pointsTierTop: "你已是最高等级。",
      pointsTierWindow: "根据过去 {months, plural, other {#}} 个月内获得的积分计算。",
      pointsTierBonus: "你的等级在每笔订单上可多获得 {percent}% 的积分。",
    },
  },
  zu: {
    admin: {
      loyaltyProgramHeading: "Amazinga okwethembeka nokuphela kwesikhathi",
      loyaltyProgramDescription:
        "Ubani obalwa njengeSilver, iGold noma iPlatinum, ukuthi izinga ngalinye lithola ini, nokuthi amaphuzu angasetshenzisiwe aphela nini.",
      loyaltyTiersHeading: "Amazinga",
      loyaltyTierWindowMonths: "Amaphuzu abalwa ezingeni",
      loyaltyTierWindowMonthsHint:
        "Izinga lekhasimende lisuka emaphuzwini aliwatholile kuleli sikhathi. Amaphuzu amadala awabalwa, ngakho izinga lagcinwa ngokuthenga.",
      loyaltyTierWindowMonthsUnit: "izinyanga emuva",
      loyaltyTierRowHint:
        "Amaphuzu okuthola kuleso sikhathi ukulifinyelela, bese kuba amaphuzu angeziwe alithola ku-oda ngalinye (0 uma engekho).",
      loyaltyTierPointsUnit: "amaphuzu",
      loyaltyTierBonusUnit: "% amaphuzu angeziwe",
      loyaltyExpiryHeading: "Ukuphela kwesikhathi",
      loyaltyExpiryEnabled: "Vumela amaphuzu aphelelwe yisikhathi",
      loyaltyExpiryEnabledHint:
        "Amaphuzu anikezwa kusukela manje aphela ngemva kwesikhathi esingezansi. Amaphuzu amakhasimende asenawo awanalo usuku lokuphela, futhi ukuvala lokhu kususa wonke amadethi okuphela.",
      loyaltyExpiryDays: "Amaphuzu ahlala",
      loyaltyExpiryDaysHint:
        "Abalwa kusukela ngosuku amaphuzu aqala ngalo ukusetshenziswa. Amakhasimende asebenzisa kuqala lawo aphela ekuqaleni.",
      loyaltyExpiryDaysUnit: "izinsuku",
      loyaltyExpiryReminderDays: "Khumbuza amakhasimende",
      loyaltyExpiryReminderDaysHint:
        "I-imeyili nesaziso ngaphambi kokuba amaphuzu aphele ngalesi sikhathi. 0 uma kungekho isikhumbuzo.",
      loyaltyExpiryReminderDaysUnit: "izinsuku ngaphambili",
    },
    store: {
      pointsExpired: "Aphelile: awasetshenziswanga ngesikhathi",
      pointsExpiring: "Amaphuzu: {points} aphelelwa yisikhathi: {date}.",
      pointsExpiringMore: "Bese {points}: {date}.",
      pointsExpiryRule:
        "Amaphuzu aphelelwa yisikhathi {days, plural, one {usuku #} other {izinsuku #}} ngemuva kokuwathola.",
      pointsTierTitle: "Izinga lakho",
      pointsTierNext: "Amaphuzu angeziwe: {points} ukufinyelela ezingeni: {tier}.",
      pointsTierTop: "Usezingeni eliphezulu.",
      pointsTierWindow:
        "Kubalwa ngamaphuzu owathole ezinyangeni ezedlule: {months, plural, one {# inyanga} other {# izinyanga}}.",
      pointsTierBonus: "Izinga lakho lithola amaphuzu angeziwe ({percent}%) ku-oda ngalinye.",
    },
  },
};

const documents = {};
for (const locale of LOCALES) {
  documents[locale] = JSON.parse(await readFile(`locales/${locale}.json`, "utf8"));
}

const check = (key, locale, value) => {
  const english = key.startsWith(ADMIN_PREFIX)
    ? EN.admin[key.slice(ADMIN_PREFIX.length)]
    : EN.store[key.slice(STORE_PREFIX.length)];
  if (!value) throw new Error(`Missing ${locale} translation for ${key}`);
  if (messageContract(english) !== messageContract(value)) {
    throw new Error(`${locale} ${key} changes the message's arguments: ${value}`);
  }
};

const set = (locale, key, value) => {
  check(key, locale, value);
  setMessage(documents[locale], key, value);
};

for (const locale of LOCALES) {
  const source = locale === "en" ? EN : T[locale];
  if (!source) throw new Error(`No translations for ${locale}`);
  for (const name of Object.keys(EN.admin)) set(locale, ADMIN_PREFIX + name, source.admin[name]);
  for (const name of Object.keys(EN.store)) set(locale, STORE_PREFIX + name, source.store[name]);
}

for (const locale of LOCALES) {
  const path = `locales/${locale}.json`;
  await writeFile(path, JSON.stringify(documents[locale], null, 2) + "\n");
  console.log(`Updated ${path}`);
}
