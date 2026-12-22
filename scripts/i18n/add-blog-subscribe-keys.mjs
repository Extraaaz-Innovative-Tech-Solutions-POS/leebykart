import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * The strings of blog post emails: the storefront's `store.blogSubscribe`
 * namespace (the comment form's box and the post email), the
 * posts table's link to the subscribers, and the post form's
 * `admin.blogPostForm.notify`. Written to en.json and the 17 locales beside it,
 * in one pass, with the same JSON.parse → mutate → JSON.stringify(data, null, 2)
 * + "\n" shape as the other add-*-keys scripts. REMOVED holds what the blog's own
 * subscriber list and its card used before the footer's form became the way in. Running it again
 * changes nothing. Run: `node scripts/i18n/add-blog-subscribe-keys.mjs`.
 */

const EN = {
  "store.blogSubscribe.comment.checkInbox": "Check your inbox to confirm",
  "store.blogSubscribe.comment.emailMe": "Email me new blog posts, store news and offers",
  "store.blogSubscribe.postEmail.readArticle": "Read the article",
  "store.blogSubscribe.postEmail.why": "You get this email because you subscribed to news from {store}.",
  "store.blogSubscribe.postEmail.unsubscribe": "Unsubscribe",
  "store.blogSubscribe.postEmail.readTime": "{count} min read",
  "admin.blogSubscribersPage.manage": "Manage subscribers",
  "admin.blogPostForm.notify.label": "Notify subscribers",
  "admin.blogPostForm.notify.description": "Email {count, plural, one {# subscriber} other {# subscribers}} when this post goes live.",
  "admin.blogPostForm.notify.sending": "Sending to subscribers: {sent} of {total}",
  "admin.blogPostForm.notify.sent": "Sent to {count, plural, one {# subscriber} other {# subscribers}}",
  "admin.blogPostForm.notify.failed": "{count} failed",
  "admin.blogPostForm.notify.emailNotSetUp": "Email is not set up, so subscribers cannot be notified.",
  "admin.blogPostForm.notify.emailSettingsLink": "Open Settings → Email"
};

const T = {
  "af": {
    "store.blogSubscribe.comment.checkInbox": "Kyk in jou inkassie om te bevestig",
    "store.blogSubscribe.comment.emailMe": "Stuur vir my nuwe blogplasings, winkelnuus en aanbiedinge per e-pos",
    "store.blogSubscribe.postEmail.readArticle": "Lees artikel",
    "store.blogSubscribe.postEmail.why": "Jy kry hierdie e-pos omdat jy op nuus van {store} ingeteken het.",
    "store.blogSubscribe.postEmail.unsubscribe": "Teken uit",
    "store.blogSubscribe.postEmail.readTime": "{count} min lees",
    "admin.blogSubscribersPage.manage": "Bestuur inskrywers",
    "admin.blogPostForm.notify.label": "Stel inskrywers in kennis",
    "admin.blogPostForm.notify.description": "Stuur 'n e-pos aan {count, plural, one {# inskrywer} other {# inskrywers}} wanneer hierdie plasing regstreeks gaan.",
    "admin.blogPostForm.notify.sending": "Stuur tans aan inskrywers: {sent} van {total}",
    "admin.blogPostForm.notify.sent": "Gestuur aan {count, plural, one {# inskrywer} other {# inskrywers}}",
    "admin.blogPostForm.notify.failed": "{count} het misluk",
    "admin.blogPostForm.notify.emailNotSetUp": "E-pos is nie opgestel nie, dus kan inskrywers nie in kennis gestel word nie.",
    "admin.blogPostForm.notify.emailSettingsLink": "Maak Instellings → E-pos oop"
  },
  "ar": {
    "store.blogSubscribe.comment.checkInbox": "تحقق من بريدك الوارد للتأكيد",
    "store.blogSubscribe.comment.emailMe": "أرسل إليّ المقالات الجديدة وأخبار المتجر والعروض عبر البريد",
    "store.blogSubscribe.postEmail.readArticle": "اقرأ المقال",
    "store.blogSubscribe.postEmail.why": "تصلك هذه الرسالة لأنك اشتركت في أخبار {store}.",
    "store.blogSubscribe.postEmail.unsubscribe": "إلغاء الاشتراك",
    "store.blogSubscribe.postEmail.readTime": "قراءة {count} د",
    "admin.blogSubscribersPage.manage": "إدارة المشتركين",
    "admin.blogPostForm.notify.label": "إشعار المشتركين",
    "admin.blogPostForm.notify.description": "مراسلة {count, plural, one {# مشترك} other {# مشتركين}} عند نشر هذا المقال.",
    "admin.blogPostForm.notify.sending": "جارٍ الإرسال إلى المشتركين: {sent} من {total}",
    "admin.blogPostForm.notify.sent": "أُرسل إلى {count, plural, one {# مشترك} other {# مشتركين}}",
    "admin.blogPostForm.notify.failed": "فشل {count}",
    "admin.blogPostForm.notify.emailNotSetUp": "البريد الإلكتروني غير مُعد، لذا لا يمكن إشعار المشتركين.",
    "admin.blogPostForm.notify.emailSettingsLink": "افتح الإعدادات ← البريد الإلكتروني"
  },
  "bn": {
    "store.blogSubscribe.comment.checkInbox": "নিশ্চিত করতে আপনার ইনবক্স দেখুন",
    "store.blogSubscribe.comment.emailMe": "আমাকে নতুন ব্লগ পোস্ট, স্টোরের খবর ও অফার ইমেইল করুন",
    "store.blogSubscribe.postEmail.readArticle": "আর্টিকেল পড়ুন",
    "store.blogSubscribe.postEmail.why": "আপনি {store} এর খবরে সাবস্ক্রাইব করেছেন বলে এই ইমেইল পাচ্ছেন।",
    "store.blogSubscribe.postEmail.unsubscribe": "আনসাবস্ক্রাইব",
    "store.blogSubscribe.postEmail.readTime": "{count} মিনিটে পড়ুন",
    "admin.blogSubscribersPage.manage": "সাবস্ক্রাইবার ম্যানেজ করুন",
    "admin.blogPostForm.notify.label": "সাবস্ক্রাইবারদের জানান",
    "admin.blogPostForm.notify.description": "এই পোস্ট লাইভ হলে {count, plural, one {# জন সাবস্ক্রাইবারকে} other {# জন সাবস্ক্রাইবারকে}} ইমেইল করা হবে।",
    "admin.blogPostForm.notify.sending": "সাবস্ক্রাইবারদের পাঠানো হচ্ছে: {total} এর মধ্যে {sent}",
    "admin.blogPostForm.notify.sent": "{count, plural, one {# জন সাবস্ক্রাইবারকে} other {# জন সাবস্ক্রাইবারকে}} পাঠানো হয়েছে",
    "admin.blogPostForm.notify.failed": "{count}টি ব্যর্থ",
    "admin.blogPostForm.notify.emailNotSetUp": "ইমেইল সেট আপ করা নেই, তাই সাবস্ক্রাইবারদের জানানো যাবে না।",
    "admin.blogPostForm.notify.emailSettingsLink": "সেটিংস → ইমেইল খুলুন"
  },
  "de": {
    "store.blogSubscribe.comment.checkInbox": "Bitte bestätige über dein Postfach",
    "store.blogSubscribe.comment.emailMe": "Neue Blogbeiträge, Shop-News und Angebote per E-Mail erhalten",
    "store.blogSubscribe.postEmail.readArticle": "Artikel lesen",
    "store.blogSubscribe.postEmail.why": "Du erhältst diese E-Mail, weil du News von {store} abonniert hast.",
    "store.blogSubscribe.postEmail.unsubscribe": "Abbestellen",
    "store.blogSubscribe.postEmail.readTime": "{count} Min. Lesezeit",
    "admin.blogSubscribersPage.manage": "Abonnenten verwalten",
    "admin.blogPostForm.notify.label": "Abonnenten benachrichtigen",
    "admin.blogPostForm.notify.description": "{count, plural, one {# Abonnenten} other {# Abonnenten}} eine E-Mail senden, wenn dieser Beitrag live geht.",
    "admin.blogPostForm.notify.sending": "Wird an Abonnenten gesendet: {sent} von {total}",
    "admin.blogPostForm.notify.sent": "An {count, plural, one {# Abonnenten} other {# Abonnenten}} gesendet",
    "admin.blogPostForm.notify.failed": "{count} fehlgeschlagen",
    "admin.blogPostForm.notify.emailNotSetUp": "E-Mail ist nicht eingerichtet, daher können Abonnenten nicht benachrichtigt werden.",
    "admin.blogPostForm.notify.emailSettingsLink": "Einstellungen → E-Mail öffnen"
  },
  "es": {
    "store.blogSubscribe.comment.checkInbox": "Revisa tu bandeja de entrada para confirmar",
    "store.blogSubscribe.comment.emailMe": "Enviarme por correo nuevas publicaciones, noticias de la tienda y ofertas",
    "store.blogSubscribe.postEmail.readArticle": "Leer artículo",
    "store.blogSubscribe.postEmail.why": "Recibes este correo porque te suscribiste a las noticias de {store}.",
    "store.blogSubscribe.postEmail.unsubscribe": "Cancelar suscripción",
    "store.blogSubscribe.postEmail.readTime": "{count} min de lectura",
    "admin.blogSubscribersPage.manage": "Gestionar suscriptores",
    "admin.blogPostForm.notify.label": "Avisar a los suscriptores",
    "admin.blogPostForm.notify.description": "Enviar un correo a {count, plural, one {# suscriptor} other {# suscriptores}} cuando esta publicación salga.",
    "admin.blogPostForm.notify.sending": "Enviando a los suscriptores: {sent} de {total}",
    "admin.blogPostForm.notify.sent": "Enviado a {count, plural, one {# suscriptor} other {# suscriptores}}",
    "admin.blogPostForm.notify.failed": "{count} fallidos",
    "admin.blogPostForm.notify.emailNotSetUp": "El correo no está configurado, así que no se puede avisar a los suscriptores.",
    "admin.blogPostForm.notify.emailSettingsLink": "Abrir Ajustes → Correo"
  },
  "fr": {
    "store.blogSubscribe.comment.checkInbox": "Consultez votre boîte de réception pour confirmer",
    "store.blogSubscribe.comment.emailMe": "M'envoyer par e-mail les nouveaux articles, actualités de la boutique et offres",
    "store.blogSubscribe.postEmail.readArticle": "Lire l'article",
    "store.blogSubscribe.postEmail.why": "Vous recevez cet e-mail car vous êtes abonné aux actualités de {store}.",
    "store.blogSubscribe.postEmail.unsubscribe": "Se désabonner",
    "store.blogSubscribe.postEmail.readTime": "{count} min de lecture",
    "admin.blogSubscribersPage.manage": "Gérer les abonnés",
    "admin.blogPostForm.notify.label": "Prévenir les abonnés",
    "admin.blogPostForm.notify.description": "Envoyer un e-mail à {count, plural, one {# abonné} other {# abonnés}} à la mise en ligne de cet article.",
    "admin.blogPostForm.notify.sending": "Envoi aux abonnés : {sent} sur {total}",
    "admin.blogPostForm.notify.sent": "Envoyé à {count, plural, one {# abonné} other {# abonnés}}",
    "admin.blogPostForm.notify.failed": "{count} en échec",
    "admin.blogPostForm.notify.emailNotSetUp": "L'e-mail n'est pas configuré, les abonnés ne peuvent donc pas être prévenus.",
    "admin.blogPostForm.notify.emailSettingsLink": "Ouvrir Paramètres → E-mail"
  },
  "ha": {
    "store.blogSubscribe.comment.checkInbox": "Duba akwatin saƙonku don tabbatarwa",
    "store.blogSubscribe.comment.emailMe": "Aiko mini sabbin rubuce-rubuce, labaran shago da tayi ta imel",
    "store.blogSubscribe.postEmail.readArticle": "Karanta labarin",
    "store.blogSubscribe.postEmail.why": "Kuna karɓar wannan imel ne saboda kun yi rajistar labarai daga {store}.",
    "store.blogSubscribe.postEmail.unsubscribe": "Cire rajista",
    "store.blogSubscribe.postEmail.readTime": "Karatun minti {count}",
    "admin.blogSubscribersPage.manage": "Sarrafa masu rajista",
    "admin.blogPostForm.notify.label": "Sanar da masu rajista",
    "admin.blogPostForm.notify.description": "Aika imel ga {count, plural, one {mai rajista #} other {masu rajista #}} idan wannan rubutun ya fita.",
    "admin.blogPostForm.notify.sending": "Ana aikawa ga masu rajista: {sent} cikin {total}",
    "admin.blogPostForm.notify.sent": "An aika ga {count, plural, one {mai rajista #} other {masu rajista #}}",
    "admin.blogPostForm.notify.failed": "{count} sun gaza",
    "admin.blogPostForm.notify.emailNotSetUp": "Ba a saita imel ba, don haka ba za a iya sanar da masu rajista ba.",
    "admin.blogPostForm.notify.emailSettingsLink": "Buɗe Saituna → Imel"
  },
  "hi": {
    "store.blogSubscribe.comment.checkInbox": "पुष्टि के लिए अपना इनबॉक्स देखें",
    "store.blogSubscribe.comment.emailMe": "मुझे नई ब्लॉग पोस्ट, स्टोर की खबरें और ऑफ़र ईमेल करें",
    "store.blogSubscribe.postEmail.readArticle": "लेख पढ़ें",
    "store.blogSubscribe.postEmail.why": "आपको यह ईमेल इसलिए मिला क्योंकि आपने {store} की खबरों के लिए सब्सक्राइब किया है।",
    "store.blogSubscribe.postEmail.unsubscribe": "अनसब्सक्राइब करें",
    "store.blogSubscribe.postEmail.readTime": "{count} मिनट का पठन",
    "admin.blogSubscribersPage.manage": "सब्सक्राइबर प्रबंधित करें",
    "admin.blogPostForm.notify.label": "सब्सक्राइबर को सूचित करें",
    "admin.blogPostForm.notify.description": "यह पोस्ट लाइव होने पर {count, plural, one {# सब्सक्राइबर} other {# सब्सक्राइबर}} को ईमेल भेजें।",
    "admin.blogPostForm.notify.sending": "सब्सक्राइबर को भेजा जा रहा है: {total} में से {sent}",
    "admin.blogPostForm.notify.sent": "{count, plural, one {# सब्सक्राइबर} other {# सब्सक्राइबर}} को भेजा गया",
    "admin.blogPostForm.notify.failed": "{count} विफल",
    "admin.blogPostForm.notify.emailNotSetUp": "ईमेल सेट अप नहीं है, इसलिए सब्सक्राइबर को सूचित नहीं किया जा सकता।",
    "admin.blogPostForm.notify.emailSettingsLink": "सेटिंग्स → ईमेल खोलें"
  },
  "ig": {
    "store.blogSubscribe.comment.checkInbox": "Lelee igbe ozi gị iji kwado",
    "store.blogSubscribe.comment.emailMe": "Zitere m akụkọ blọọgụ ọhụrụ, ozi ụlọ ahịa na onyinye site na email",
    "store.blogSubscribe.postEmail.readArticle": "Gụọ akụkọ",
    "store.blogSubscribe.postEmail.why": "Ị na-enweta email a n'ihi na i denyere aha maka ozi sitere na {store}.",
    "store.blogSubscribe.postEmail.unsubscribe": "Kwụsị ndenye aha",
    "store.blogSubscribe.postEmail.readTime": "Ọgụgụ nkeji {count}",
    "admin.blogSubscribersPage.manage": "Jikwaa ndị denyere aha",
    "admin.blogPostForm.notify.label": "Gwa ndị denyere aha",
    "admin.blogPostForm.notify.description": "Zitere {count, plural, one {onye # denyere aha} other {ndị # denyere aha}} email mgbe akụkọ a pụtara.",
    "admin.blogPostForm.notify.sending": "Na-ezigara ndị denyere aha: {sent} n'ime {total}",
    "admin.blogPostForm.notify.sent": "E zigara {count, plural, one {onye # denyere aha} other {ndị # denyere aha}}",
    "admin.blogPostForm.notify.failed": "{count} dara",
    "admin.blogPostForm.notify.emailNotSetUp": "Edobeghị email, ya mere enweghị ike ịgwa ndị denyere aha.",
    "admin.blogPostForm.notify.emailSettingsLink": "Mepee Ntọala → Email"
  },
  "ja": {
    "store.blogSubscribe.comment.checkInbox": "受信トレイを確認して登録を完了してください",
    "store.blogSubscribe.comment.emailMe": "新しいブログ記事、ストアのお知らせ、特典をメールで受け取る",
    "store.blogSubscribe.postEmail.readArticle": "記事を読む",
    "store.blogSubscribe.postEmail.why": "{store} のお知らせを購読しているため、このメールをお送りしています。",
    "store.blogSubscribe.postEmail.unsubscribe": "購読を解除",
    "store.blogSubscribe.postEmail.readTime": "読了 {count} 分",
    "admin.blogSubscribersPage.manage": "購読者を管理",
    "admin.blogPostForm.notify.label": "購読者に通知",
    "admin.blogPostForm.notify.description": "この記事の公開時に{count, plural, other {# 人の購読者}}へメールを送信します。",
    "admin.blogPostForm.notify.sending": "購読者に送信中: {total} 件中 {sent} 件",
    "admin.blogPostForm.notify.sent": "{count, plural, other {# 人の購読者}}に送信しました",
    "admin.blogPostForm.notify.failed": "{count} 件失敗",
    "admin.blogPostForm.notify.emailNotSetUp": "メールが設定されていないため、購読者に通知できません。",
    "admin.blogPostForm.notify.emailSettingsLink": "設定 → メールを開く"
  },
  "nl": {
    "store.blogSubscribe.comment.checkInbox": "Kijk in je inbox om te bevestigen",
    "store.blogSubscribe.comment.emailMe": "Mail me nieuwe blogberichten, winkelnieuws en aanbiedingen",
    "store.blogSubscribe.postEmail.readArticle": "Artikel lezen",
    "store.blogSubscribe.postEmail.why": "Je krijgt deze e-mail omdat je je hebt geabonneerd op nieuws van {store}.",
    "store.blogSubscribe.postEmail.unsubscribe": "Afmelden",
    "store.blogSubscribe.postEmail.readTime": "{count} min lezen",
    "admin.blogSubscribersPage.manage": "Abonnees beheren",
    "admin.blogPostForm.notify.label": "Abonnees informeren",
    "admin.blogPostForm.notify.description": "E-mail {count, plural, one {# abonnee} other {# abonnees}} wanneer dit bericht live gaat.",
    "admin.blogPostForm.notify.sending": "Bezig met verzenden naar abonnees: {sent} van {total}",
    "admin.blogPostForm.notify.sent": "Verzonden naar {count, plural, one {# abonnee} other {# abonnees}}",
    "admin.blogPostForm.notify.failed": "{count} mislukt",
    "admin.blogPostForm.notify.emailNotSetUp": "E-mail is niet ingesteld, dus abonnees kunnen niet worden geïnformeerd.",
    "admin.blogPostForm.notify.emailSettingsLink": "Open Instellingen → E-mail"
  },
  "sw": {
    "store.blogSubscribe.comment.checkInbox": "Angalia kikasha chako ili kuthibitisha",
    "store.blogSubscribe.comment.emailMe": "Nitumie machapisho mapya, habari za duka na ofa kwa barua pepe",
    "store.blogSubscribe.postEmail.readArticle": "Soma makala",
    "store.blogSubscribe.postEmail.why": "Unapata barua pepe hii kwa sababu ulijisajili kupata habari kutoka {store}.",
    "store.blogSubscribe.postEmail.unsubscribe": "Jiondoe",
    "store.blogSubscribe.postEmail.readTime": "Dakika {count} za kusoma",
    "admin.blogSubscribersPage.manage": "Dhibiti waliojisajili",
    "admin.blogPostForm.notify.label": "Wajulishe waliojisajili",
    "admin.blogPostForm.notify.description": "Tuma barua pepe kwa {count, plural, one {aliyejisajili #} other {waliojisajili #}} chapisho hili likitoka.",
    "admin.blogPostForm.notify.sending": "Inatuma kwa waliojisajili: {sent} kati ya {total}",
    "admin.blogPostForm.notify.sent": "Imetumwa kwa {count, plural, one {aliyejisajili #} other {waliojisajili #}}",
    "admin.blogPostForm.notify.failed": "{count} zimeshindwa",
    "admin.blogPostForm.notify.emailNotSetUp": "Barua pepe haijawekwa, kwa hivyo waliojisajili hawawezi kujulishwa.",
    "admin.blogPostForm.notify.emailSettingsLink": "Fungua Mipangilio → Barua pepe"
  },
  "tr": {
    "store.blogSubscribe.comment.checkInbox": "Onaylamak için gelen kutunuzu kontrol edin",
    "store.blogSubscribe.comment.emailMe": "Bana yeni blog yazılarını, mağaza haberlerini ve fırsatları e-postayla gönder",
    "store.blogSubscribe.postEmail.readArticle": "Makaleyi oku",
    "store.blogSubscribe.postEmail.why": "{store} haberlerine abone olduğunuz için bu e-postayı alıyorsunuz.",
    "store.blogSubscribe.postEmail.unsubscribe": "Abonelikten çık",
    "store.blogSubscribe.postEmail.readTime": "{count} dk okuma",
    "admin.blogSubscribersPage.manage": "Aboneleri yönet",
    "admin.blogPostForm.notify.label": "Aboneleri bilgilendir",
    "admin.blogPostForm.notify.description": "Bu yazı yayına girdiğinde {count, plural, one {# aboneye} other {# aboneye}} e-posta gönder.",
    "admin.blogPostForm.notify.sending": "Abonelere gönderiliyor: {sent} / {total}",
    "admin.blogPostForm.notify.sent": "{count, plural, one {# aboneye} other {# aboneye}} gönderildi",
    "admin.blogPostForm.notify.failed": "{count} başarısız",
    "admin.blogPostForm.notify.emailNotSetUp": "E-posta ayarlanmadığı için aboneler bilgilendirilemiyor.",
    "admin.blogPostForm.notify.emailSettingsLink": "Ayarlar → E-posta'yı aç"
  },
  "xh": {
    "store.blogSubscribe.comment.checkInbox": "Jonga ibhokisi yakho yokungena ukuze uqinisekise",
    "store.blogSubscribe.comment.emailMe": "Ndithumelele izithuba ezintsha, iindaba zevenkile nezibonelelo nge-imeyile",
    "store.blogSubscribe.postEmail.readArticle": "Funda inqaku",
    "store.blogSubscribe.postEmail.why": "Ufumana le imeyile kuba ubhalisele iindaba ezivela ku-{store}.",
    "store.blogSubscribe.postEmail.unsubscribe": "Rhoxisa ubhaliso",
    "store.blogSubscribe.postEmail.readTime": "Imizuzu engu-{count} yokufunda",
    "admin.blogSubscribersPage.manage": "Lawula ababhalisi",
    "admin.blogPostForm.notify.label": "Yazisa ababhalisi",
    "admin.blogPostForm.notify.description": "Thumela i-imeyile {count, plural, one {kumbhalisi #} other {kubabhalisi #}} xa esi sithuba siphuma.",
    "admin.blogPostForm.notify.sending": "Kuthunyelwa kubabhalisi: {sent} kwezi-{total}",
    "admin.blogPostForm.notify.sent": "Kuthunyelwe {count, plural, one {kumbhalisi #} other {kubabhalisi #}}",
    "admin.blogPostForm.notify.failed": "{count} akuphumelelanga",
    "admin.blogPostForm.notify.emailNotSetUp": "I-imeyile ayisetwanga, ngoko ababhalisi abanakwaziswa.",
    "admin.blogPostForm.notify.emailSettingsLink": "Vula Iisetingi → I-imeyile"
  },
  "yo": {
    "store.blogSubscribe.comment.checkInbox": "Ṣàyẹ̀wò àpótí ìwé rẹ láti jẹ́rìí sí i",
    "store.blogSubscribe.comment.emailMe": "Fi àwọn àkọsílẹ̀ tuntun, ìròyìn ilé ìtajà àti ẹ̀bùn ránṣẹ́ sí mi nípasẹ̀ ímeèlì",
    "store.blogSubscribe.postEmail.readArticle": "Ka àpilẹ̀kọ",
    "store.blogSubscribe.postEmail.why": "O ń gba ímeèlì yìí nítorí pé o forúkọ sílẹ̀ fún ìròyìn láti {store}.",
    "store.blogSubscribe.postEmail.unsubscribe": "Yọ orúkọ kúrò",
    "store.blogSubscribe.postEmail.readTime": "Ìṣẹ́jú {count} láti kà",
    "admin.blogSubscribersPage.manage": "Ṣàkóso àwọn olùforúkọsílẹ̀",
    "admin.blogPostForm.notify.label": "Sọ fún àwọn olùforúkọsílẹ̀",
    "admin.blogPostForm.notify.description": "Fi ímeèlì ránṣẹ́ sí {count, plural, one {olùforúkọsílẹ̀ #} other {àwọn olùforúkọsílẹ̀ #}} nígbà tí àkọsílẹ̀ yìí bá jáde.",
    "admin.blogPostForm.notify.sending": "Ń fi ránṣẹ́ sí àwọn olùforúkọsílẹ̀: {sent} nínú {total}",
    "admin.blogPostForm.notify.sent": "A ti fi ránṣẹ́ sí {count, plural, one {olùforúkọsílẹ̀ #} other {àwọn olùforúkọsílẹ̀ #}}",
    "admin.blogPostForm.notify.failed": "{count} kùnà",
    "admin.blogPostForm.notify.emailNotSetUp": "A kò tíì ṣètò ímeèlì, nítorí náà a kò lè sọ fún àwọn olùforúkọsílẹ̀.",
    "admin.blogPostForm.notify.emailSettingsLink": "Ṣí Ètò → Ímeèlì"
  },
  "zh": {
    "store.blogSubscribe.comment.checkInbox": "请查看收件箱以确认",
    "store.blogSubscribe.comment.emailMe": "通过邮件向我发送新博客文章、商店资讯和优惠",
    "store.blogSubscribe.postEmail.readArticle": "阅读文章",
    "store.blogSubscribe.postEmail.why": "你收到此邮件是因为你订阅了 {store} 的资讯。",
    "store.blogSubscribe.postEmail.unsubscribe": "退订",
    "store.blogSubscribe.postEmail.readTime": "阅读 {count} 分钟",
    "admin.blogSubscribersPage.manage": "管理订阅者",
    "admin.blogPostForm.notify.label": "通知订阅者",
    "admin.blogPostForm.notify.description": "此文章上线时向 {count, plural, other {# 位订阅者}}发送邮件。",
    "admin.blogPostForm.notify.sending": "正在发送给订阅者:{sent} / {total}",
    "admin.blogPostForm.notify.sent": "已发送给 {count, plural, other {# 位订阅者}}",
    "admin.blogPostForm.notify.failed": "{count} 封失败",
    "admin.blogPostForm.notify.emailNotSetUp": "邮件尚未设置,因此无法通知订阅者。",
    "admin.blogPostForm.notify.emailSettingsLink": "打开设置 → 邮件"
  },
  "zu": {
    "store.blogSubscribe.comment.checkInbox": "Bheka ibhokisi lakho lokungenayo ukuze uqinisekise",
    "store.blogSubscribe.comment.emailMe": "Ngithumelele okuthunyelwe okusha, izindaba zesitolo neminikelo nge-imeyili",
    "store.blogSubscribe.postEmail.readArticle": "Funda i-athikili",
    "store.blogSubscribe.postEmail.why": "Uthola le imeyili ngoba ubhalisele izindaba ezivela ku-{store}.",
    "store.blogSubscribe.postEmail.unsubscribe": "Khansela ukubhalisa",
    "store.blogSubscribe.postEmail.readTime": "Imizuzu engu-{count} yokufunda",
    "admin.blogSubscribersPage.manage": "Phatha ababhalisile",
    "admin.blogPostForm.notify.label": "Yazisa ababhalisile",
    "admin.blogPostForm.notify.description": "Thumela i-imeyili {count, plural, one {kobhalisile #} other {kubabhalisile #}} uma lokhu kuthunyelwe kuphuma.",
    "admin.blogPostForm.notify.sending": "Kuthunyelwa kubabhalisile: {sent} kokungu-{total}",
    "admin.blogPostForm.notify.sent": "Kuthunyelwe {count, plural, one {kobhalisile #} other {kubabhalisile #}}",
    "admin.blogPostForm.notify.failed": "{count} kuhlulekile",
    "admin.blogPostForm.notify.emailNotSetUp": "I-imeyili ayisethiwe, ngakho ababhalisile abakwazi ukwaziswa.",
    "admin.blogPostForm.notify.emailSettingsLink": "Vula Izilungiselelo → I-imeyili"
  }
};

const REMOVED = {
  "store.blogSubscribe": ["confirmPage", "unsubscribePage", "invalidLink", "confirmEmail", "card"],
  "admin.blogSubscribersPage": [
    "title", "searchPlaceholder", "empty", "tabs", "status", "source", "columns",
    "actions", "confirm", "toast", "stats",
  ],
};

async function writeLocale(locale, strings) {
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  for (const [parent, names] of Object.entries(REMOVED)) {
    const node = parent.split(".").reduce((value, part) => value?.[part], document);
    if (node) for (const name of names) delete node[name];
  }
  for (const [key, english] of Object.entries(EN)) {
    const translated = strings[key];
    if (messageContract(english) !== messageContract(translated)) {
      throw new Error(`${locale} ${key} changes the message's arguments: ${translated}`);
    }
    setMessage(document, key, translated);
  }
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}

await writeLocale("en", EN);
for (const [locale, strings] of Object.entries(T)) await writeLocale(locale, strings);
