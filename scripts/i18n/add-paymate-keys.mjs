import { readFile, writeFile } from "node:fs/promises";
import { flattenMessages, messageContract, setMessage } from "./messages.mjs";

/**
 * PayMate's strings in the 17 locales beside English: the admin payment card
 * and its setup guide, the payment-transactions label, checkout, and the
 * pre-order balance card. English (locales/en.json) is the source and is read,
 * never written. Same JSON.parse → mutate → JSON.stringify(data, null, 2) +
 * "\n" shape as the other add-*-keys scripts, so each file's diff is just
 * these keys; running it again changes nothing. Run:
 * `node scripts/i18n/add-paymate-keys.mjs`.
 *
 * Names on PayMate's own portal (Developers → API keys, the Checkout, Payments
 * and Refunds scopes, pm_live_, the sandbox page's succeeded/failed/cancelled)
 * stay in English, as PayMate shows them; Storify's own labels are quoted as
 * each locale's settings screen spells them.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

/** Keys the rebuild on PayMate's real API removed. */
const REMOVED = [
  "admin.settings.payment.paymate.merchantIdPlaceholder",
  "admin.settings.payment.paymate.secretKeyPlaceholder",
  "admin.settings.payment.fields.merchantId",
];

const P = "admin.settings.payment.paymate.";
const B = "orders.preorderBalance.";

/** Written in every locale, in English's order. */
const WRITTEN = [
  `${P}apiKeyPlaceholder`,
  `${P}webhookSecretPlaceholder`,
  `${P}modeHint`,
  `${P}sandboxWarning`,
  `${P}webhookUrlHint`,
  `${P}refundHint`,
  `${P}guide.step1`,
  `${P}guide.step2`,
  `${P}guide.step3`,
  `${P}guide.step4`,
  `${P}guide.caution`,
  `${P}guide.link`,
  `${P}guide.docs`,
  `${B}payWithPaymate`,
  `${B}paymateFailed`,
  `${B}paymateCancelled`,
  `${B}paymatePending`,
];

/** Unchanged in English since the first build: kept where already translated. */
const KEPT = [
  `${P}description`,
  `${P}guide.title`,
  "admin.paymentTransactionsPage.providers.paymate",
  "checkout.payment.paymateRedirect",
];

const API_KEY = "pm_live_…";

const T = {
  af: {
    written: [
      API_KEY,
      "Die eindpuntgeheim wat PayMate wys wanneer jy die webhaak byvoeg",
      "“Regstreeks” merk 'n bestelling eers as betaal wanneer 'n regte beursie die geld geneem het. “Sandbox” aanvaar ook PayMate se Sandbox-beursie, wat geen geld skuif nie.",
      "Sandbox-modus is aan: enigiemand wat by die betaalpunt PayMate se Sandbox-beursie kies, se bestelling word as betaal gemerk sonder dat hulle betaal. Skakel oor na “Regstreeks” voordat jy regte bestellings neem.",
      "Voeg dit by onder Developers → Webhooks in PayMate se handelaarsportaal. PayMate sê slegs deur sy webhaak watter betaling 'n bestelling gekry het, so bestellings kan nie daarsonder bevestig word nie.",
      "Terugbetalings gaan vanaf die bestellingsbladsy terug deur PayMate. 'n Betaling wat PayMate as slegs volle terugbetaling merk, kan net in sy geheel terugbetaal word.",
      "Maak in PayMate se handelaarsportaal Developers → API keys oop en skep 'n sleutel met die toestemmings (scopes) Checkout, Payments en Refunds. Plak dit in “API-sleutel”: dit begin met pm_live_ en word net een keer gewys. As jy die sleutel tot toegelate IP's beperk, sluit hierdie bediener se adres in.",
      "Maak Developers → Webhooks oop, voeg die webhaak-URL hierbo by en plak die eindpuntgeheim wat net een keer gewys word in “Webhaakgeheim”. Stoor, en gebruik dan “Toets verbinding”.",
      "Totdat PayMate jou besigheid goedkeur, verskyn slegs sy Sandbox-beursie by die betaalpunt. Om 'n betaling te probeer, stel “Modus” op “Sandbox” en kies dan succeeded, failed of cancelled op PayMate se sandbox-bladsy.",
      "Stel “Modus” terug op “Regstreeks” voordat jy regte bestellings neem.",
      "Jy het nie 'n handelaar-ID nodig nie, en die betaalskakel is opsioneel: die winkel maak vir elke bestelling 'n betaalblad oop met jou API-sleutel. Die webhaak is verpligtend — daarsonder kan kopers betaal, maar hul bestellings bly hangend.",
      "Maak PayMate se integrasiegids oop",
      "Die volledige gids is in die handelaarsportaal onder Developers → Integration.",
      "Betaal met PayMate",
      "PayMate kon nie die betaling voltooi nie. Niks is gehef nie — probeer asseblief weer.",
      "Die PayMate-betaling is gekanselleer. Niks is gehef nie.",
      "PayMate bevestig die betaling nog. Hierdie bladsy wys dit sodra dit klaar is.",
    ],
    kept: [
      "PayMate, vir kopers wat in Etiopiese birr betaal",
      "PayMate-opstellinggids",
      "PayMate",
      "Betaal veilig deur PayMate.",
    ],
  },
  ar: {
    written: [
      API_KEY,
      "سرّ نقطة النهاية الذي يعرضه PayMate عند إضافة الـ webhook",
      "في وضع «مباشر» لا يُعلَّم الطلب مدفوعًا إلا عندما تتسلّم محفظة حقيقية المال. أما «بيئة الاختبار» فتقبل أيضًا محفظة Sandbox من PayMate، التي لا تنقل أي أموال.",
      "وضع بيئة الاختبار مفعّل: أي شخص يختار محفظة Sandbox من PayMate عند الدفع يُعلَّم طلبه مدفوعًا دون أن يدفع. بدّل إلى «مباشر» قبل أن تستقبل طلبات حقيقية.",
      "أضف هذا العنوان ضمن Developers → Webhooks في بوابة تجّار PayMate. لا يُخبر PayMate بالدفعة التي حصل عليها الطلب إلا عبر الـ webhook، لذا لا يمكن تأكيد الطلبات بدونه.",
      "تُعاد المبالغ المستردة عبر PayMate من صفحة الطلب. الدفعة التي يحددها PayMate بأنها تُسترد كاملة فقط لا يمكن استردادها إلا بالكامل.",
      "في بوابة تجّار PayMate، افتح Developers → API keys وأنشئ مفتاحًا بالصلاحيات (scopes) Checkout وPayments وRefunds. الصقه في «مفتاح API»: يبدأ بـ pm_live_ ويُعرض مرة واحدة فقط. إذا قيّدت المفتاح بعناوين IP مسموح بها، فأضف عنوان هذا الخادم.",
      "افتح Developers → Webhooks، وأضف عنوان الـ webhook الظاهر أعلاه، ثم الصق سرّ نقطة النهاية الذي يُعرض مرة واحدة فقط في «سر الـ webhook». احفظ، ثم استخدم «اختبار الاتصال».",
      "إلى أن يوافق PayMate على نشاطك التجاري، لا تظهر عند الدفع إلا محفظة Sandbox الخاصة به. لتجربة دفعة، غيّر «الوضع» إلى «بيئة الاختبار»، ثم اختر succeeded أو failed أو cancelled في صفحة الـ sandbox لدى PayMate.",
      "أعِد «الوضع» إلى «مباشر» قبل أن تستقبل طلبات حقيقية.",
      "لا تحتاج إلى رقم تعريف تاجر، ورابط الدفع اختياري: يفتح المتجر صفحة دفع لكل طلب باستخدام مفتاح API الخاص بك. الـ webhook إلزامي — بدونه يستطيع المتسوقون الدفع، لكن طلباتهم تبقى معلّقة.",
      "افتح دليل التكامل من PayMate",
      "الدليل الكامل موجود في بوابة التجّار ضمن Developers → Integration.",
      "ادفع عبر PayMate",
      "تعذّر على PayMate إتمام الدفع. لم يُخصم أي مبلغ — يُرجى المحاولة مرة أخرى.",
      "أُلغي الدفع عبر PayMate. لم يُخصم أي مبلغ.",
      "ما زال PayMate يؤكد الدفع. ستعرضه هذه الصفحة فور اكتمال التأكيد.",
    ],
    kept: [
      "PayMate، للمتسوقين الذين يدفعون بالبير الإثيوبي",
      "دليل إعداد PayMate",
      "PayMate",
      "ادفع بأمان عبر PayMate.",
    ],
  },
  bn: {
    written: [
      API_KEY,
      "ওয়েবহুক যোগ করার সময় PayMate যে এন্ডপয়েন্ট সিক্রেট দেখায়",
      "“লাইভ” মোডে কোনো অর্ডার তখনই পেইড হিসেবে চিহ্নিত হয়, যখন একটি আসল ওয়ালেট টাকা নিয়েছে। “স্যান্ডবক্স” PayMate-এর Sandbox ওয়ালেটও গ্রহণ করে, যেখানে কোনো টাকা লেনদেন হয় না।",
      "স্যান্ডবক্স মোড চালু আছে: চেকআউটে যে কেউ PayMate-এর Sandbox ওয়ালেট বেছে নিলে টাকা না দিয়েই তার অর্ডার পেইড হিসেবে চিহ্নিত হয়। আসল অর্ডার নেওয়ার আগে “লাইভ”-এ বদলে নিন।",
      "PayMate মার্চেন্ট পোর্টালের Developers → Webhooks-এ এটি যোগ করুন। কোন অর্ডার কোন পেমেন্ট পেয়েছে, তা PayMate কেবল তার ওয়েবহুকের মাধ্যমেই জানায়, তাই এটি ছাড়া অর্ডার নিশ্চিত করা যায় না।",
      "রিফান্ড অর্ডারের পেজ থেকে PayMate-এর মাধ্যমে ফেরত যায়। যে পেমেন্টকে PayMate কেবল পুরো রিফান্ডযোগ্য হিসেবে চিহ্নিত করে, সেটি কেবল পুরোটাই রিফান্ড করা যায়।",
      "PayMate মার্চেন্ট পোর্টালে Developers → API keys খুলুন এবং Checkout, Payments ও Refunds স্কোপসহ একটি কী তৈরি করুন। সেটি “API কী”-তে পেস্ট করুন: এটি pm_live_ দিয়ে শুরু হয় এবং কেবল একবারই দেখানো হয়। কী-টিকে অনুমোদিত IP-তে সীমাবদ্ধ করলে এই সার্ভারের ঠিকানাও যোগ করুন।",
      "Developers → Webhooks খুলুন, উপরে দেখানো ওয়েবহুক URL যোগ করুন, আর কেবল একবার দেখানো এন্ডপয়েন্ট সিক্রেটটি “ওয়েবহুক সিক্রেট”-এ পেস্ট করুন। সেভ করুন, তারপর “সংযোগ পরীক্ষা করুন” ব্যবহার করুন।",
      "PayMate আপনার ব্যবসা অনুমোদন না করা পর্যন্ত চেকআউটে কেবল তাদের Sandbox ওয়ালেট দেখা যাবে। একটি পেমেন্ট পরীক্ষা করতে “মোড” “স্যান্ডবক্স”-এ দিন, তারপর PayMate-এর sandbox পেজে succeeded, failed বা cancelled বেছে নিন।",
      "আসল অর্ডার নেওয়ার আগে “মোড” আবার “লাইভ”-এ ফিরিয়ে দিন।",
      "মার্চেন্ট আইডির দরকার নেই, আর পেমেন্ট লিংক ঐচ্ছিক: আপনার API কী দিয়ে স্টোর প্রতিটি অর্ডারের জন্য একটি চেকআউট খোলে। ওয়েবহুক বাধ্যতামূলক — এটি না থাকলে ক্রেতারা পেমেন্ট করতে পারবেন, কিন্তু তাদের অর্ডার পেন্ডিং থেকে যাবে।",
      "PayMate-এর ইন্টিগ্রেশন গাইড খুলুন",
      "পুরো গাইডটি মার্চেন্ট পোর্টালের Developers → Integration-এ আছে।",
      "PayMate দিয়ে পরিশোধ করুন",
      "PayMate পেমেন্টটি সম্পন্ন করতে পারেনি। কোনো টাকা কাটা হয়নি — আবার চেষ্টা করুন।",
      "PayMate পেমেন্ট বাতিল হয়েছে। কোনো টাকা কাটা হয়নি।",
      "PayMate এখনো পেমেন্টটি নিশ্চিত করছে। নিশ্চিত হলেই এই পেজে দেখা যাবে।",
    ],
    kept: [
      "PayMate, ইথিওপিয়ান বির-এ পেমেন্ট করা ক্রেতাদের জন্য",
      "PayMate সেটআপ গাইড",
      "PayMate",
      "PayMate-এর মাধ্যমে নিরাপদে পেমেন্ট করুন।",
    ],
  },
  de: {
    written: [
      API_KEY,
      "Das Endpunkt-Secret, das PayMate beim Hinzufügen des Webhooks anzeigt",
      "„Live“ markiert eine Bestellung erst dann als bezahlt, wenn eine echte Wallet das Geld eingezogen hat. „Sandbox“ akzeptiert zusätzlich die Sandbox-Wallet von PayMate, bei der kein Geld fließt.",
      "Der Sandbox-Modus ist aktiv: Wer an der Kasse die Sandbox-Wallet von PayMate wählt, bekommt seine Bestellung als bezahlt markiert, ohne zu zahlen. Wechseln Sie zu „Live“, bevor Sie echte Bestellungen annehmen.",
      "Fügen Sie diese Adresse im PayMate-Händlerportal unter Developers → Webhooks hinzu. Welche Zahlung eine Bestellung erhalten hat, teilt PayMate nur über seinen Webhook mit – ohne ihn lassen sich Bestellungen nicht bestätigen.",
      "Erstattungen laufen von der Bestellseite aus über PayMate zurück. Eine Zahlung, die PayMate als nur vollständig erstattbar kennzeichnet, kann nur vollständig erstattet werden.",
      "Öffnen Sie im PayMate-Händlerportal Developers → API keys und erstellen Sie einen Schlüssel mit den Berechtigungen (Scopes) Checkout, Payments und Refunds. Fügen Sie ihn unter „API-Schlüssel“ ein: Er beginnt mit pm_live_ und wird nur einmal angezeigt. Wenn Sie den Schlüssel auf zugelassene IPs beschränken, nehmen Sie die Adresse dieses Servers auf.",
      "Öffnen Sie Developers → Webhooks, fügen Sie die oben angezeigte Webhook-URL hinzu und tragen Sie das nur einmal angezeigte Endpunkt-Secret unter „Webhook-Secret“ ein. Speichern Sie und nutzen Sie dann „Verbindung testen“.",
      "Bis PayMate Ihr Unternehmen freigibt, erscheint an der Kasse nur seine Sandbox-Wallet. Um eine Zahlung auszuprobieren, stellen Sie „Modus“ auf „Sandbox“ und wählen Sie dann auf der Sandbox-Seite von PayMate succeeded, failed oder cancelled.",
      "Stellen Sie „Modus“ wieder auf „Live“, bevor Sie echte Bestellungen annehmen.",
      "Sie brauchen keine Händler-ID, und der Zahlungslink ist optional: Der Shop öffnet mit Ihrem API-Schlüssel für jede Bestellung einen eigenen Checkout. Der Webhook ist Pflicht – ohne ihn können Kundinnen und Kunden zwar bezahlen, ihre Bestellungen bleiben aber ausstehend.",
      "Integrationsanleitung von PayMate öffnen",
      "Die vollständige Anleitung finden Sie im Händlerportal unter Developers → Integration.",
      "Mit PayMate bezahlen",
      "PayMate konnte die Zahlung nicht abschließen. Es wurde nichts belastet – bitte versuchen Sie es erneut.",
      "Die PayMate-Zahlung wurde abgebrochen. Es wurde nichts belastet.",
      "PayMate bestätigt die Zahlung noch. Diese Seite zeigt sie, sobald das geschehen ist.",
    ],
    kept: [
      "PayMate, für Kundschaft, die in äthiopischen Birr bezahlt",
      "PayMate-Einrichtungsanleitung",
      "PayMate",
      "Sicher über PayMate bezahlen.",
    ],
  },
  es: {
    written: [
      API_KEY,
      "El secreto del endpoint que PayMate muestra al añadir el webhook",
      "«En vivo» marca un pedido como pagado solo cuando una billetera real ha cobrado el dinero. «Sandbox» acepta además la billetera Sandbox de PayMate, que no mueve dinero.",
      "El modo Sandbox está activado: cualquiera que elija la billetera Sandbox de PayMate al pagar verá su pedido marcado como pagado sin pagar. Cambia a «En vivo» antes de aceptar pedidos reales.",
      "Añádela en Developers → Webhooks, en el portal de comerciantes de PayMate. PayMate solo indica qué pago recibió un pedido a través de su webhook, así que sin él los pedidos no se pueden confirmar.",
      "Los reembolsos se devuelven a través de PayMate desde la página del pedido. Un pago que PayMate marca como reembolsable solo en su totalidad solo puede reembolsarse completo.",
      "En el portal de comerciantes de PayMate, abre Developers → API keys y crea una clave con los permisos (scopes) Checkout, Payments y Refunds. Pégala en «Clave de la API»: empieza por pm_live_ y solo se muestra una vez. Si limitas la clave a IP permitidas, incluye la dirección de este servidor.",
      "Abre Developers → Webhooks, añade la URL del webhook que aparece arriba y pega en «Secreto del webhook» el secreto del endpoint, que solo se muestra una vez. Guarda y luego usa «Probar conexión».",
      "Hasta que PayMate apruebe tu negocio, al pagar solo aparece su billetera Sandbox. Para probar un pago, cambia «Modo» a «Sandbox» y elige succeeded, failed o cancelled en la página sandbox de PayMate.",
      "Vuelve a poner «Modo» en «En vivo» antes de aceptar pedidos reales.",
      "No necesitas un ID de comerciante, y el enlace de pago es opcional: la tienda abre un pago para cada pedido con tu clave de API. El webhook es obligatorio: sin él, los compradores pueden pagar, pero sus pedidos quedan pendientes.",
      "Abrir la guía de integración de PayMate",
      "La guía completa está en el portal de comerciantes, en Developers → Integration.",
      "Pagar con PayMate",
      "PayMate no pudo completar el pago. No se ha cobrado nada; inténtalo de nuevo.",
      "Se canceló el pago con PayMate. No se ha cobrado nada.",
      "PayMate todavía está confirmando el pago. Esta página lo mostrará en cuanto termine.",
    ],
    kept: [
      "PayMate, para compradores que pagan en birr etíope",
      "Guía de configuración de PayMate",
      "PayMate",
      "Paga de forma segura a través de PayMate.",
    ],
  },
  fr: {
    written: [
      API_KEY,
      "Le secret du point de terminaison affiché par PayMate lors de l'ajout du webhook",
      "« En direct » ne marque une commande comme payée que lorsqu'un vrai portefeuille a encaissé l'argent. « Sandbox » accepte aussi le portefeuille Sandbox de PayMate, qui ne fait circuler aucun argent.",
      "Le mode Sandbox est activé : toute personne qui choisit le portefeuille Sandbox de PayMate au paiement voit sa commande marquée comme payée sans avoir payé. Passez en « En direct » avant de prendre de vraies commandes.",
      "Ajoutez cette adresse dans Developers → Webhooks, sur le portail marchand PayMate. PayMate n'indique quel paiement une commande a reçu que par son webhook : sans lui, les commandes ne peuvent pas être confirmées.",
      "Les remboursements repassent par PayMate depuis la page de la commande. Un paiement que PayMate marque comme remboursable uniquement en totalité ne peut être remboursé qu'en entier.",
      "Sur le portail marchand PayMate, ouvrez Developers → API keys et créez une clé avec les autorisations (scopes) Checkout, Payments et Refunds. Collez-la dans « Clé API » : elle commence par pm_live_ et n'est affichée qu'une fois. Si vous limitez la clé à des IP autorisées, ajoutez l'adresse de ce serveur.",
      "Ouvrez Developers → Webhooks, ajoutez l'URL du webhook affichée ci-dessus, puis collez dans « Secret du webhook » le secret du point de terminaison, affiché une seule fois. Enregistrez, puis utilisez « Tester la connexion ».",
      "Tant que PayMate n'a pas approuvé votre entreprise, seul son portefeuille Sandbox apparaît au paiement. Pour essayer un paiement, passez « Mode » sur « Sandbox », puis choisissez succeeded, failed ou cancelled sur la page sandbox de PayMate.",
      "Remettez « Mode » sur « En direct » avant de prendre de vraies commandes.",
      "Vous n'avez pas besoin d'identifiant marchand, et le lien de paiement est facultatif : la boutique ouvre un paiement pour chaque commande avec votre clé API. Le webhook est obligatoire — sans lui, les acheteurs peuvent payer, mais leurs commandes restent en attente.",
      "Ouvrir le guide d'intégration de PayMate",
      "Le guide complet se trouve sur le portail marchand, sous Developers → Integration.",
      "Payer avec PayMate",
      "PayMate n'a pas pu finaliser le paiement. Rien n'a été débité — veuillez réessayer.",
      "Le paiement PayMate a été annulé. Rien n'a été débité.",
      "PayMate confirme encore le paiement. Cette page l'affichera dès que ce sera fait.",
    ],
    kept: [
      "PayMate, pour les acheteurs qui paient en birr éthiopien",
      "Guide de configuration PayMate",
      "PayMate",
      "Payez en toute sécurité via PayMate.",
    ],
  },
  ha: {
    written: [
      API_KEY,
      "Sirrin endpoint da PayMate ke nunawa lokacin da ka ƙara webhook",
      "“Kai tsaye” yana sanya oda a matsayin wadda aka biya ne kawai idan walat na gaske ya karɓi kuɗin. “Sandbox” kuma yana karɓar walat ɗin Sandbox na PayMate, wanda ba ya motsa kuɗi ko kaɗan.",
      "Yanayin Sandbox yana kunne: duk wanda ya zaɓi walat ɗin Sandbox na PayMate wajen biya, za a sanya odarsa a matsayin an biya ba tare da ya biya ba. Ka koma “Kai tsaye” kafin ka fara karɓar oda na gaske.",
      "Ƙara wannan a ƙarƙashin Developers → Webhooks a shafin ƴan kasuwa na PayMate. PayMate yana bayyana wane biya oda ta samu ne ta hanyar webhook ɗinsa kawai, don haka ba za a iya tabbatar da oda ba tare da shi ba.",
      "Maida kuɗi yana komawa ta hanyar PayMate daga shafin oda. Biyan da PayMate ya sanya a matsayin wanda ake maida shi gaba ɗaya kawai, ana iya maida shi ne gaba ɗaya kawai.",
      "A shafin ƴan kasuwa na PayMate, buɗe Developers → API keys ka ƙirƙiri maɓalli mai izini (scopes) na Checkout, Payments da Refunds. Liƙa shi a cikin “Maɓallin API”: yana farawa da pm_live_ kuma ana nuna shi sau ɗaya kawai. Idan ka takaita maɓallin ga adiresoshin IP da aka yarda da su, ka haɗa da adireshin wannan sabar.",
      "Buɗe Developers → Webhooks, ka ƙara URL ɗin webhook da aka nuna a sama, sannan ka liƙa sirrin endpoint da ake nunawa sau ɗaya kawai a cikin “Sirrin webhook”. Ka adana, sannan ka yi amfani da “Gwada haɗi”.",
      "Har sai PayMate ya amince da kasuwancinka, walat ɗin Sandbox nasa kawai zai bayyana wajen biya. Don gwada biya, ka sauya “Yanayi” zuwa “Sandbox”, sannan ka zaɓi succeeded, failed ko cancelled a shafin sandbox na PayMate.",
      "Ka mayar da “Yanayi” zuwa “Kai tsaye” kafin ka fara karɓar oda na gaske.",
      "Ba ka buƙatar ID ɗan kasuwa, kuma hanyar biya (payment link) zaɓi ce: shagon yana buɗe shafin biya ga kowace oda da maɓallin API ɗinka. Webhook dole ne — ba tare da shi ba, masu siye za su iya biya, amma odarsu za ta ci gaba da jira.",
      "Buɗe jagoran haɗawa na PayMate",
      "Cikakken jagoran yana a shafin ƴan kasuwa a ƙarƙashin Developers → Integration.",
      "Biya da PayMate",
      "PayMate ya kasa kammala biyan. Ba a cire komai ba — da fatan za a sake gwadawa.",
      "An soke biyan PayMate. Ba a cire komai ba.",
      "PayMate yana ci gaba da tabbatar da biyan. Wannan shafin zai nuna shi da zarar ya kammala.",
    ],
    kept: [
      "PayMate, don masu siye da suke biya a birr na Habasha",
      "Jagoran saitin PayMate",
      "PayMate",
      "Biya lafiya ta hanyar PayMate.",
    ],
  },
  hi: {
    written: [
      API_KEY,
      "वेबहुक जोड़ते समय PayMate जो एंडपॉइंट सीक्रेट दिखाता है",
      "“लाइव” मोड किसी ऑर्डर को तभी भुगतान किया हुआ मानता है जब किसी असली वॉलेट ने पैसे ले लिए हों। “सैंडबॉक्स” PayMate के Sandbox वॉलेट को भी स्वीकार करता है, जिसमें कोई पैसा नहीं जाता।",
      "सैंडबॉक्स मोड चालू है: चेकआउट पर जो भी PayMate का Sandbox वॉलेट चुनता है, उसका ऑर्डर बिना भुगतान के ही भुगतान किया हुआ मान लिया जाता है। असली ऑर्डर लेने से पहले “लाइव” पर स्विच करें।",
      "इसे PayMate मर्चेंट पोर्टल में Developers → Webhooks के अंतर्गत जोड़ें। किसी ऑर्डर को कौन-सा भुगतान मिला, यह PayMate केवल अपने वेबहुक से बताता है, इसलिए इसके बिना ऑर्डर की पुष्टि नहीं हो सकती।",
      "रिफ़ंड ऑर्डर पेज से PayMate के ज़रिए वापस जाते हैं। जिस भुगतान को PayMate केवल पूरे रिफ़ंड योग्य के रूप में चिह्नित करता है, उसे केवल पूरा ही रिफ़ंड किया जा सकता है।",
      "PayMate मर्चेंट पोर्टल में Developers → API keys खोलें और Checkout, Payments और Refunds स्कोप वाली एक कुंजी बनाएँ। उसे “API कुंजी” में पेस्ट करें: यह pm_live_ से शुरू होती है और केवल एक बार दिखाई जाती है। अगर आप कुंजी को अनुमत IP तक सीमित करते हैं, तो इस सर्वर का पता भी शामिल करें।",
      "Developers → Webhooks खोलें, ऊपर दिखाया गया वेबहुक URL जोड़ें, और केवल एक बार दिखने वाला एंडपॉइंट सीक्रेट “वेबहुक सीक्रेट” में पेस्ट करें। सेव करें, फिर “कनेक्शन परीक्षण करें” का उपयोग करें।",
      "जब तक PayMate आपके व्यवसाय को स्वीकृत नहीं करता, चेकआउट पर केवल उसका Sandbox वॉलेट दिखेगा। भुगतान आज़माने के लिए “मोड” को “सैंडबॉक्स” पर करें, फिर PayMate के sandbox पेज पर succeeded, failed या cancelled चुनें।",
      "असली ऑर्डर लेने से पहले “मोड” को फिर से “लाइव” पर कर दें।",
      "आपको मर्चेंट आईडी की ज़रूरत नहीं है, और पेमेंट लिंक वैकल्पिक है: स्टोर आपकी API कुंजी से हर ऑर्डर के लिए एक चेकआउट खोलता है। वेबहुक ज़रूरी है — इसके बिना खरीदार भुगतान तो कर सकते हैं, लेकिन उनके ऑर्डर लंबित रहेंगे।",
      "PayMate की इंटीग्रेशन गाइड खोलें",
      "पूरी गाइड मर्चेंट पोर्टल में Developers → Integration के अंतर्गत है।",
      "PayMate से भुगतान करें",
      "PayMate भुगतान पूरा नहीं कर सका। कुछ भी नहीं काटा गया — कृपया फिर से कोशिश करें।",
      "PayMate भुगतान रद्द कर दिया गया। कुछ भी नहीं काटा गया।",
      "PayMate अभी भुगतान की पुष्टि कर रहा है। पुष्टि होते ही यह पेज उसे दिखाएगा।",
    ],
    kept: [
      "PayMate, इथियोपियाई बिर में भुगतान करने वाले खरीदारों के लिए",
      "PayMate सेटअप गाइड",
      "PayMate",
      "PayMate के माध्यम से सुरक्षित भुगतान करें।",
    ],
  },
  ig: {
    written: [
      API_KEY,
      "Ihe nzuzo endpoint nke PayMate na-egosi mgbe ị tinyere webhook",
      "“Ndụ” na-akara iwu na a kwụọla ya ụgwọ naanị mgbe wallet n'ezie natara ego ahụ. “Sandbox” na-anabatakwa Sandbox wallet nke PayMate, nke na-anaghị ebugharị ego ọ bụla.",
      "Usoro Sandbox gbanyere: onye ọ bụla họọrọ Sandbox wallet nke PayMate n'oge ịkwụ ụgwọ ga-ahụ ka a kaa iwu ya na a kwụọla ụgwọ, n'agbanyeghị na o kwụghị. Gbanwee gaa na “Ndụ” tupu ị nabata iwu n'ezie.",
      "Tinye nke a n'okpuru Developers → Webhooks na portal ndị ahịa PayMate. PayMate na-akọ ụgwọ iwu natara naanị site na webhook ya, ya mere enweghị ike ịkwado iwu na-enweghị ya.",
      "Nkwụghachi na-alaghachi site na PayMate site na ibe iwu. Ụgwọ PayMate kara dị ka nke a na-akwụghachi naanị n'uju, enwere ike ịkwụghachi ya naanị n'uju.",
      "Na portal ndị ahịa PayMate, mepee Developers → API keys ma mepụta igodo nwere ikike (scopes) Checkout, Payments na Refunds. Mado ya na “Igodo API”: ọ na-amalite na pm_live_, a na-egosikwa ya naanị otu ugboro. Ọ bụrụ na i kpachie igodo ahụ na adreesị IP ekwenyere, tinyekwa adreesị sava a.",
      "Mepee Developers → Webhooks, tinye URL webhook egosiri n'elu, ma mado ihe nzuzo endpoint a na-egosi naanị otu ugboro na “Ihe nzuzo webhook”. Chekwaa, wee jiri “Nwaa njikọ”.",
      "Ruo mgbe PayMate kwadoro azụmahịa gị, naanị Sandbox wallet ya ga-apụta n'oge ịkwụ ụgwọ. Iji nwalee ịkwụ ụgwọ, gbanwee “Usoro” ka ọ bụrụ “Sandbox”, wee họrọ succeeded, failed ma ọ bụ cancelled na ibe sandbox nke PayMate.",
      "Gbanwee “Usoro” laghachi na “Ndụ” tupu ị nabata iwu n'ezie.",
      "Ịchọghị ID onye ahịa, njikọ ịkwụ ụgwọ (payment link) bụkwa nhọrọ: ụlọ ahịa na-emepe ibe ịkwụ ụgwọ maka iwu ọ bụla site na igodo API gị. Webhook dị mkpa — na-enweghị ya, ndị na-azụ ahịa nwere ike ịkwụ ụgwọ, mana iwu ha ga-anọgide na-echere.",
      "Mepee nduzi njikọ nke PayMate",
      "Nduzi zuru ezu dị na portal ndị ahịa n'okpuru Developers → Integration.",
      "Kwụọ ụgwọ na PayMate",
      "PayMate enweghị ike imecha ịkwụ ụgwọ ahụ. Ewepụghị ego ọ bụla — biko nwaa ọzọ.",
      "Akagbuola ịkwụ ụgwọ PayMate. Ewepụghị ego ọ bụla.",
      "PayMate ka na-akwado ịkwụ ụgwọ ahụ. Ibe a ga-egosi ya ozugbo o mechara.",
    ],
    kept: [
      "PayMate, maka ndị na-azụ ahịa na-akwụ ụgwọ na birr Ethiopia",
      "Nduzi ntọlite PayMate",
      "PayMate",
      "Kwụọ ụgwọ nke ọma site na PayMate.",
    ],
  },
  ja: {
    written: [
      API_KEY,
      "Webhook を追加したときに PayMate が表示するエンドポイントシークレット",
      "「本番」では、実際のウォレットで支払いが行われた場合にのみ注文を支払い済みにします。「サンドボックス」では、お金が動かない PayMate の Sandbox ウォレットも受け付けます。",
      "サンドボックスモードがオンです。決済時に PayMate の Sandbox ウォレットを選んだ人は、支払わなくても注文が支払い済みになります。実際の注文を受ける前に「本番」に切り替えてください。",
      "PayMate の加盟店ポータルの Developers → Webhooks にこの URL を追加してください。PayMate は注文がどの支払いを受けたかを Webhook でしか知らせないため、これがないと注文を確定できません。",
      "返金は注文ページから PayMate を通じて行われます。PayMate が全額返金のみとしている支払いは、全額でしか返金できません。",
      "PayMate の加盟店ポータルで Developers → API keys を開き、Checkout、Payments、Refunds のスコープを持つキーを作成します。それを「API キー」に貼り付けてください。キーは pm_live_ で始まり、一度しか表示されません。許可する IP でキーを制限する場合は、このサーバーのアドレスも含めてください。",
      "Developers → Webhooks を開き、上に表示されている Webhook URL を追加して、一度だけ表示されるエンドポイントシークレットを「Webhook シークレット」に貼り付けます。保存したら「接続テスト」を実行してください。",
      "PayMate があなたのビジネスを承認するまでは、決済画面には Sandbox ウォレットしか表示されません。支払いを試すには「モード」を「サンドボックス」に切り替え、PayMate のサンドボックスページで succeeded、failed、cancelled のいずれかを選んでください。",
      "実際の注文を受ける前に「モード」を「本番」に戻してください。",
      "加盟店 ID は不要で、支払いリンクは任意です。ストアがお使いの API キーで注文ごとに決済画面を開きます。Webhook は必須です。これがないと、購入者は支払えても注文が保留のままになります。",
      "PayMate の連携ガイドを開く",
      "完全なガイドは加盟店ポータルの Developers → Integration にあります。",
      "PayMate で支払う",
      "PayMate で支払いを完了できませんでした。請求はされていません。もう一度お試しください。",
      "PayMate での支払いはキャンセルされました。請求はされていません。",
      "PayMate がまだ支払いを確認中です。確認され次第、このページに表示されます。",
    ],
    kept: [
      "PayMate。エチオピア・ブルで支払う購入者向け",
      "PayMate セットアップガイド",
      "PayMate",
      "PayMate で安全に支払う。",
    ],
  },
  nl: {
    written: [
      API_KEY,
      "Het endpointgeheim dat PayMate toont wanneer je de webhook toevoegt",
      "‘Live’ markeert een bestelling pas als betaald wanneer een echte wallet het geld heeft ontvangen. ‘Sandbox’ accepteert ook de Sandbox-wallet van PayMate, waarbij geen geld wordt overgemaakt.",
      "De Sandbox-modus staat aan: iedereen die bij het afrekenen de Sandbox-wallet van PayMate kiest, krijgt zijn bestelling als betaald gemarkeerd zonder te betalen. Schakel over naar ‘Live’ voordat je echte bestellingen aanneemt.",
      "Voeg dit toe onder Developers → Webhooks in het handelaarsportaal van PayMate. PayMate laat alleen via zijn webhook weten welke betaling een bestelling heeft gekregen, dus zonder webhook kunnen bestellingen niet worden bevestigd.",
      "Terugbetalingen gaan vanaf de bestelpagina via PayMate terug. Een betaling die PayMate als alleen volledig terug te betalen markeert, kan alleen in zijn geheel worden terugbetaald.",
      "Open in het handelaarsportaal van PayMate Developers → API keys en maak een sleutel met de rechten (scopes) Checkout, Payments en Refunds. Plak die in ‘API-sleutel’: hij begint met pm_live_ en wordt maar één keer getoond. Beperk je de sleutel tot toegestane IP-adressen, voeg dan het adres van deze server toe.",
      "Open Developers → Webhooks, voeg de webhook-URL hierboven toe en plak het endpointgeheim, dat maar één keer wordt getoond, in ‘Webhookgeheim’. Sla op en gebruik dan ‘Verbinding testen’.",
      "Tot PayMate je bedrijf goedkeurt, verschijnt bij het afrekenen alleen de Sandbox-wallet. Om een betaling te proberen, zet je ‘Modus’ op ‘Sandbox’ en kies je op de sandboxpagina van PayMate succeeded, failed of cancelled.",
      "Zet ‘Modus’ terug op ‘Live’ voordat je echte bestellingen aanneemt.",
      "Je hebt geen handelaars-ID nodig en de betaallink is optioneel: de winkel opent met je API-sleutel voor elke bestelling een eigen afrekenpagina. De webhook is verplicht — zonder webhook kunnen klanten betalen, maar blijven hun bestellingen in behandeling.",
      "Open de integratiegids van PayMate",
      "De volledige gids staat in het handelaarsportaal onder Developers → Integration.",
      "Betaal met PayMate",
      "PayMate kon de betaling niet afronden. Er is niets afgeschreven — probeer het opnieuw.",
      "De PayMate-betaling is geannuleerd. Er is niets afgeschreven.",
      "PayMate bevestigt de betaling nog. Deze pagina toont het zodra dat klaar is.",
    ],
    kept: [
      "PayMate, voor klanten die betalen in Ethiopische birr",
      "PayMate-installatiegids",
      "PayMate",
      "Betaal veilig via PayMate.",
    ],
  },
  sw: {
    written: [
      API_KEY,
      "Siri ya endpoint ambayo PayMate huonyesha unapoongeza webhook",
      "“Moja kwa moja” huweka agizo kuwa limelipwa tu pale pochi halisi ilipochukua pesa. “Sandbox” hukubali pia pochi ya Sandbox ya PayMate, ambayo haihamishi pesa yoyote.",
      "Hali ya Sandbox imewashwa: yeyote anayechagua pochi ya Sandbox ya PayMate wakati wa kulipa, agizo lake huwekwa kuwa limelipwa bila yeye kulipa. Badilisha kuwa “Moja kwa moja” kabla ya kupokea maagizo halisi.",
      "Ongeza hii chini ya Developers → Webhooks kwenye lango la wafanyabiashara la PayMate. PayMate huonyesha ni malipo gani agizo lilipata kupitia webhook yake tu, kwa hiyo maagizo hayawezi kuthibitishwa bila hiyo.",
      "Marejesho hurudishwa kupitia PayMate kutoka ukurasa wa agizo. Malipo ambayo PayMate imeyaweka kuwa ya kurejeshwa kikamilifu tu yanaweza kurejeshwa kikamilifu pekee.",
      "Kwenye lango la wafanyabiashara la PayMate, fungua Developers → API keys na uunde ufunguo wenye ruhusa (scopes) Checkout, Payments na Refunds. Ubandike kwenye “Ufunguo wa API”: huanza na pm_live_ na huonyeshwa mara moja tu. Ukiuwekea ufunguo mipaka ya anwani za IP zinazoruhusiwa, jumuisha anwani ya seva hii.",
      "Fungua Developers → Webhooks, ongeza URL ya webhook iliyoonyeshwa hapo juu, kisha ubandike siri ya endpoint inayoonyeshwa mara moja tu kwenye “Siri ya webhook”. Hifadhi, kisha tumia “Jaribu muunganisho”.",
      "Hadi PayMate itakapoidhinisha biashara yako, ni pochi yake ya Sandbox pekee itakayoonekana wakati wa kulipa. Ili kujaribu malipo, badilisha “Hali” kuwa “Sandbox”, kisha uchague succeeded, failed au cancelled kwenye ukurasa wa sandbox wa PayMate.",
      "Rudisha “Hali” kuwa “Moja kwa moja” kabla ya kupokea maagizo halisi.",
      "Huhitaji kitambulisho cha mfanyabiashara, na kiungo cha malipo ni hiari: duka hufungua ukurasa wa malipo kwa kila agizo kwa kutumia ufunguo wako wa API. Webhook ni lazima — bila hiyo, wanunuzi wanaweza kulipa, lakini maagizo yao yatabaki yakisubiri.",
      "Fungua mwongozo wa muunganisho wa PayMate",
      "Mwongozo kamili uko kwenye lango la wafanyabiashara chini ya Developers → Integration.",
      "Lipa kwa PayMate",
      "PayMate haikuweza kukamilisha malipo. Hakuna kilichotozwa — tafadhali jaribu tena.",
      "Malipo ya PayMate yameghairiwa. Hakuna kilichotozwa.",
      "PayMate bado inathibitisha malipo. Ukurasa huu utaonyesha mara itakapokamilika.",
    ],
    kept: [
      "PayMate, kwa wanunuzi wanaolipa kwa birr ya Ethiopia",
      "Mwongozo wa usanidi wa PayMate",
      "PayMate",
      "Lipa kwa usalama kupitia PayMate.",
    ],
  },
  tr: {
    written: [
      API_KEY,
      "Webhook'u eklediğinizde PayMate'in gösterdiği uç nokta gizli anahtarı",
      "“Canlı” modu, bir siparişi yalnızca gerçek bir cüzdan parayı aldığında ödenmiş olarak işaretler. “Test Ortamı” ise ayrıca PayMate'in hiç para hareket ettirmeyen Sandbox cüzdanını da kabul eder.",
      "Test Ortamı modu açık: ödeme sırasında PayMate'in Sandbox cüzdanını seçen herkesin siparişi, ödeme yapmadan ödenmiş olarak işaretlenir. Gerçek sipariş almadan önce “Canlı” moda geçin.",
      "Bunu PayMate satıcı portalında Developers → Webhooks altına ekleyin. PayMate, bir siparişin hangi ödemeyi aldığını yalnızca webhook'u üzerinden bildirir; bu yüzden webhook olmadan siparişler onaylanamaz.",
      "İadeler sipariş sayfasından PayMate üzerinden geri gönderilir. PayMate'in yalnızca tam iade edilebilir olarak işaretlediği bir ödeme yalnızca tamamen iade edilebilir.",
      "PayMate satıcı portalında Developers → API keys bölümünü açın ve Checkout, Payments ve Refunds kapsamlarına (scopes) sahip bir anahtar oluşturun. Anahtarı “API Anahtarı” alanına yapıştırın: pm_live_ ile başlar ve yalnızca bir kez gösterilir. Anahtarı izin verilen IP'lerle sınırlarsanız bu sunucunun adresini de ekleyin.",
      "Developers → Webhooks bölümünü açın, yukarıda gösterilen webhook URL'sini ekleyin ve yalnızca bir kez gösterilen uç nokta gizli anahtarını “Webhook gizli anahtarı” alanına yapıştırın. Kaydedin, ardından “Bağlantıyı test et” düğmesini kullanın.",
      "PayMate işletmenizi onaylayana kadar ödeme sırasında yalnızca Sandbox cüzdanı görünür. Bir ödemeyi denemek için “Mod” ayarını “Test Ortamı” yapın, ardından PayMate'in sandbox sayfasında succeeded, failed veya cancelled seçin.",
      "Gerçek sipariş almadan önce “Mod” ayarını yeniden “Canlı” yapın.",
      "Satıcı kimliğine ihtiyacınız yok, ödeme bağlantısı ise isteğe bağlıdır: mağaza, API anahtarınızla her sipariş için bir ödeme sayfası açar. Webhook zorunludur — webhook olmadan alışveriş yapanlar ödeme yapabilir, ancak siparişleri beklemede kalır.",
      "PayMate'in entegrasyon kılavuzunu aç",
      "Kılavuzun tamamı satıcı portalında Developers → Integration altındadır.",
      "PayMate ile öde",
      "PayMate ödemeyi tamamlayamadı. Hiçbir ücret alınmadı — lütfen tekrar deneyin.",
      "PayMate ödemesi iptal edildi. Hiçbir ücret alınmadı.",
      "PayMate ödemeyi hâlâ onaylıyor. Onaylanır onaylanmaz bu sayfada görünecek.",
    ],
    kept: [
      "PayMate, Etiyopya birr'i ile ödeme yapan alışveriş yapanlar için",
      "PayMate kurulum kılavuzu",
      "PayMate",
      "PayMate ile güvenle ödeyin.",
    ],
  },
  xh: {
    written: [
      API_KEY,
      "Imfihlo ye-endpoint eboniswa yi-PayMate xa usongeza i-webhook",
      "“Bukhoma” iphawula iodolo njengehlawulweyo kuphela xa isipaji sokwenyani sithathe imali. “Sandbox” ikwamkela nesipaji se-Sandbox se-PayMate, esingahambisi mali kwaphela.",
      "Imowudi ye-Sandbox ivuliwe: nabani na okhetha isipaji se-Sandbox se-PayMate xa ehlawula, iodolo yakhe iya kuphawulwa njengehlawulweyo engakhange ahlawule. Tshintshela ku-“Bukhoma” ngaphambi kokuba wamkele iiodolo zokwenyani.",
      "Yongeza oku phantsi kwe-Developers → Webhooks kwiphotali yabarhwebi ye-PayMate. I-PayMate ixela ukuba iodolo ifumene eyiphi intlawulo kuphela nge-webhook yayo, ngoko iiodolo azinakuqinisekiswa ngaphandle kwayo.",
      "Iimbuyiselo zibuyiswa nge-PayMate ukusuka kwiphepha leodolo. Intlawulo ephawulwe yi-PayMate njengebuyiselwa yonke kuphela inokubuyiselwa yonke kuphela.",
      "Kwiphotali yabarhwebi ye-PayMate, vula i-Developers → API keys uze wenze isitshixo esinemvume (scopes) ye-Checkout, Payments ne-Refunds. Sincamathisele ku-“Isitshixo se-API”: siqala nge-pm_live_ kwaye siboniswa kanye kuphela. Ukuba usithintela isitshixo kwiidilesi ze-IP ezivunyelweyo, quka nedilesi yale seva.",
      "Vula i-Developers → Webhooks, yongeza i-URL ye-webhook eboniswe ngasentla, uze uncamathisele imfihlo ye-endpoint eboniswa kanye kuphela ku-“Imfihlo ye-webhook”. Gcina, uze usebenzise “Vavanya uqhagamshelo”.",
      "Ide i-PayMate ivume ishishini lakho, sisipaji sayo se-Sandbox kuphela esiza kuvela xa kuhlawulwa. Ukuzama intlawulo, tshintsha “Imowudi” ibe “Sandbox”, uze ukhethe succeeded, failed okanye cancelled kwiphepha le-sandbox le-PayMate.",
      "Buyisela “Imowudi” ku-“Bukhoma” ngaphambi kokuba wamkele iiodolo zokwenyani.",
      "Akufuneki ID yomrhwebi, kwaye ikhonkco lokuhlawula (payment link) alinyanzelekanga: ivenkile ivula iphepha lokuhlawula kwiodolo nganye ngesitshixo sakho se-API. I-webhook iyanyanzeliswa — ngaphandle kwayo, abathengi banokuhlawula, kodwa iiodolo zabo zihlala zilindile.",
      "Vula isikhokelo sokudibanisa se-PayMate",
      "Isikhokelo esipheleleyo sikwiphotali yabarhwebi phantsi kwe-Developers → Integration.",
      "Hlawula nge-PayMate",
      "I-PayMate ayikwazanga kugqiba intlawulo. Akukho nto ihlawulisiweyo — nceda uzame kwakhona.",
      "Intlawulo ye-PayMate irhoxisiwe. Akukho nto ihlawulisiweyo.",
      "I-PayMate isaqinisekisa intlawulo. Eli phepha liza kuyibonisa xa sele igqibile.",
    ],
    kept: [
      "PayMate, kubathengi abahlawula nge-birr yaseEthiopia",
      "Isikhokelo sokumisela i-PayMate",
      "PayMate",
      "Hlawula ngokhuseleko nge-PayMate.",
    ],
  },
  yo: {
    written: [
      API_KEY,
      "Àṣírí endpoint tí PayMate máa ń fi hàn nígbà tí o bá fi webhook kún un",
      "“Ní tààràtà” máa ń sàmì sí ìpàṣẹ pé a ti sanwó rẹ̀ kìkì nígbà tí àpò owó gidi bá ti gba owó náà. “Sandbox” tún máa ń gba àpò owó Sandbox ti PayMate, tí kì í gbé owó kankan.",
      "Ipò Sandbox wà ní títàn: ẹnikẹ́ni tí ó bá yan àpò owó Sandbox ti PayMate nígbà ìsanwó yóò rí i pé a sàmì sí ìpàṣẹ rẹ̀ pé ó ti sanwó láìjẹ́ pé ó sanwó. Yí padà sí “Ní tààràtà” kí o tó gba àwọn ìpàṣẹ gidi.",
      "Fi èyí kún un lábẹ́ Developers → Webhooks nínú ẹnu-ọ̀nà oníṣòwò PayMate. PayMate máa ń sọ ìsanwó tí ìpàṣẹ kan gbà nípasẹ̀ webhook rẹ̀ nìkan, nítorí náà a kò lè jẹ́rìí àwọn ìpàṣẹ láìsí i.",
      "Àwọn ìdápadà máa ń padà nípasẹ̀ PayMate láti ojú ìwé ìpàṣẹ. Ìsanwó tí PayMate bá sàmì sí gẹ́gẹ́ bí èyí tí a lè dá padà lódindi nìkan, a lè dá a padà lódindi nìkan.",
      "Nínú ẹnu-ọ̀nà oníṣòwò PayMate, ṣí Developers → API keys kí o sì ṣẹ̀dá kọ́kọ́rọ́ tí ó ní àṣẹ (scopes) Checkout, Payments àti Refunds. Lẹ̀ ẹ́ sínú “Kọ́kọ́rọ́ API”: ó máa ń bẹ̀rẹ̀ pẹ̀lú pm_live_, a sì máa ń fi hàn lẹ́ẹ̀kan ṣoṣo. Bí o bá fi kọ́kọ́rọ́ náà mọ àwọn IP tí a gbà láàyè, fi àdírẹ́sì sáfà yìí kún un.",
      "Ṣí Developers → Webhooks, fi URL webhook tí a fi hàn lókè kún un, kí o sì lẹ àṣírí endpoint tí a máa ń fi hàn lẹ́ẹ̀kan ṣoṣo sínú “Àṣírí webhook”. Fi pamọ́, lẹ́yìn náà lo “Dán ìsopọ̀ wò”.",
      "Títí PayMate yóò fi fọwọ́ sí iṣẹ́ òwò rẹ, àpò owó Sandbox rẹ̀ nìkan ni yóò hàn nígbà ìsanwó. Láti dán ìsanwó wò, yí “Ipò” padà sí “Sandbox”, lẹ́yìn náà yan succeeded, failed tàbí cancelled lórí ojú ìwé sandbox ti PayMate.",
      "Dá “Ipò” padà sí “Ní tààràtà” kí o tó gba àwọn ìpàṣẹ gidi.",
      "O kò nílò ID oníṣòwò, ìjápọ̀ ìsanwó (payment link) sì jẹ́ àṣàyàn: ṣọ́ọ̀bù náà máa ń ṣí ojú ìwé ìsanwó fún ìpàṣẹ kọ̀ọ̀kan pẹ̀lú kọ́kọ́rọ́ API rẹ. Webhook jẹ́ dandan — láìsí i, àwọn olùrajà lè sanwó, ṣùgbọ́n ìpàṣẹ wọn yóò wà ní ìdádúró.",
      "Ṣí ìtọ́nisọ́nà ìsopọ̀ ti PayMate",
      "Ìtọ́nisọ́nà kíkún wà nínú ẹnu-ọ̀nà oníṣòwò lábẹ́ Developers → Integration.",
      "Sanwó pẹ̀lú PayMate",
      "PayMate kò lè parí ìsanwó náà. A kò gba owó kankan — jọ̀wọ́ gbìyànjú lẹ́ẹ̀kan sí i.",
      "A ti fagilé ìsanwó PayMate. A kò gba owó kankan.",
      "PayMate ṣì ń jẹ́rìí ìsanwó náà. Ojú ìwé yìí yóò fi hàn ní kété tí ó bá parí.",
    ],
    kept: [
      "PayMate, fún àwọn olùrajà tí ń sanwó ní birr Etiópíà",
      "Ìtọ́nisọ́nà ìṣètò PayMate",
      "PayMate",
      "Sanwó láìléwu nípasẹ̀ PayMate.",
    ],
  },
  zh: {
    written: [
      API_KEY,
      "添加 Webhook 时 PayMate 显示的端点密钥",
      "“正式”模式下，只有真实钱包收到款项后订单才会标记为已付款。“沙盒”模式还会接受 PayMate 的 Sandbox 钱包，该钱包不会转移任何资金。",
      "沙盒模式已开启：任何人在结账时选择 PayMate 的 Sandbox 钱包，其订单都会在未付款的情况下被标记为已付款。接收真实订单前，请切换到“正式”。",
      "请在 PayMate 商户门户的 Developers → Webhooks 中添加此地址。PayMate 只通过 Webhook 告知订单收到了哪笔付款，因此没有它就无法确认订单。",
      "退款会从订单页面通过 PayMate 退回。被 PayMate 标记为仅可全额退款的付款，只能全额退款。",
      "在 PayMate 商户门户中打开 Developers → API keys，创建一个具有 Checkout、Payments 和 Refunds 权限范围（scopes）的密钥。将其粘贴到“API 密钥”中：它以 pm_live_ 开头，且只显示一次。如果你将密钥限制为允许的 IP，请把这台服务器的地址也加进去。",
      "打开 Developers → Webhooks，添加上方显示的 Webhook URL，并将仅显示一次的端点密钥粘贴到“Webhook 密钥”中。保存后，使用“测试连接”。",
      "在 PayMate 批准你的商家之前，结账时只会出现其 Sandbox 钱包。要试付一笔款项，请将“模式”切换为“沙盒”，然后在 PayMate 的沙盒页面上选择 succeeded、failed 或 cancelled。",
      "接收真实订单前，请将“模式”切换回“正式”。",
      "你不需要商户 ID，付款链接也是可选的：商店会使用你的 API 密钥为每个订单打开一个结账页面。Webhook 是必需的——没有它，购物者虽然可以付款，但订单会一直处于待处理状态。",
      "打开 PayMate 集成指南",
      "完整指南位于商户门户的 Developers → Integration 中。",
      "使用 PayMate 付款",
      "PayMate 未能完成付款，未扣除任何费用，请重试。",
      "PayMate 付款已取消，未扣除任何费用。",
      "PayMate 仍在确认付款，确认后此页面会立即显示。",
    ],
    kept: [
      "PayMate，适用于以埃塞俄比亚比尔付款的购物者",
      "PayMate 设置指南",
      "PayMate",
      "通过 PayMate 安全付款。",
    ],
  },
  zu: {
    written: [
      API_KEY,
      "Imfihlo ye-endpoint ekhonjiswa yi-PayMate lapho wengeza i-webhook",
      "“Bukhoma” iphawula i-oda njengelikhokhelwe kuphela lapho isikhwama sangempela sithathe imali. “I-sandbox” iphinde yamukele isikhwama se-Sandbox se-PayMate, esingahambisi mali nhlobo.",
      "Imodi ye-Sandbox ivuliwe: noma ubani okhetha isikhwama se-Sandbox se-PayMate lapho ekhokha, i-oda lakhe lizophawulwa njengelikhokhelwe engakhokhanga. Shintshela ku-“Bukhoma” ngaphambi kokuthi wamukele ama-oda angempela.",
      "Yengeza lokhu ngaphansi kwe-Developers → Webhooks kuphothali yabathengisi ye-PayMate. I-PayMate isho ukuthi i-oda lithole yiphi inkokhelo kuphela nge-webhook yayo, ngakho ama-oda awakwazi ukuqinisekiswa ngaphandle kwayo.",
      "Izimbuyiselo zibuyiselwa nge-PayMate kusukela ekhasini le-oda. Inkokhelo i-PayMate eyiphawula njengebuyiselwa yonke kuphela ingabuyiselwa yonke kuphela.",
      "Kuphothali yabathengisi ye-PayMate, vula i-Developers → API keys bese udala ukhiye onemvume (scopes) ye-Checkout, Payments ne-Refunds. Wunamathisele ku-“Ukhiye we-API”: uqala nge-pm_live_ futhi ukhonjiswa kanye kuphela. Uma ukhawulela ukhiye kumakheli e-IP avunyelwe, faka nekheli lale seva.",
      "Vula i-Developers → Webhooks, wengeze i-URL ye-webhook ekhonjiswe ngenhla, bese unamathisela imfihlo ye-endpoint ekhonjiswa kanye kuphela ku-“Imfihlo ye-webhook”. Londoloza, bese usebenzisa “Hlola uxhumano”.",
      "Kuze kube yilapho i-PayMate igunyaza ibhizinisi lakho, kuzovela isikhwama sayo se-Sandbox kuphela lapho kukhokhwa. Ukuze uzame inkokhelo, shintsha “Imodi” ibe “I-sandbox”, bese ukhetha succeeded, failed noma cancelled ekhasini le-sandbox le-PayMate.",
      "Buyisela “Imodi” ku-“Bukhoma” ngaphambi kokuthi wamukele ama-oda angempela.",
      "Awudingi i-ID yomthengisi, futhi isixhumanisi sokukhokha (payment link) siyazikhethela: isitolo sivula ikhasi lokukhokha le-oda ngalinye ngokhiye wakho we-API. I-webhook iyadingeka — ngaphandle kwayo, abathengi bangakhokha, kodwa ama-oda abo ahlala elindile.",
      "Vula umhlahlandlela wokuxhuma we-PayMate",
      "Umhlahlandlela ogcwele usekuphothali yabathengisi ngaphansi kwe-Developers → Integration.",
      "Khokha nge-PayMate",
      "I-PayMate ayikwazanga ukuqedela inkokhelo. Akukho okukhokhisiwe — sicela uzame futhi.",
      "Inkokhelo ye-PayMate ikhanseliwe. Akukho okukhokhisiwe.",
      "I-PayMate isaqinisekisa inkokhelo. Leli khasi lizoyibonisa uma isiqedile.",
    ],
    kept: [
      "PayMate, kwabathengi abakhokha nge-birr yase-Ethiopia",
      "Umhlahlandlela wokusetha we-PayMate",
      "PayMate",
      "Khokha ngokuphepha nge-PayMate.",
    ],
  },
};

/**
 * The payment link field, added after the rebuild: an optional code the
 * connection test checks. Its label, placeholder and hint, in that order.
 */
const LINK = [`${P}paymentLinkCode`, `${P}paymentLinkCodePlaceholder`, `${P}paymentLinkCodeHint`];

const LINK_T = {
  af: ["Betaalskakelkode","Die kode aan die einde van payments.paymate.et/pay/…","Opsioneel. 'n Betaalskakel wat jy onder Payment links in PayMate se portaal geskep het: plak sy kode of sy betaal-URL. “Toets verbinding” kyk of dit aktief is. Die betaalpunt maak steeds vir elke bestelling 'n sessie oop met jou API-sleutel."],
  ar: ["رمز رابط الدفع","الرمز في نهاية payments.paymate.et/pay/…","اختياري. رابط دفع أنشأته ضمن Payment links في بوابة PayMate: الصق رمزه أو عنوان صفحة الدفع الخاصة به. يتحقق «اختبار الاتصال» من أنه مفعّل. يظل المتجر يفتح جلسة دفع لكل طلب باستخدام مفتاح API الخاص بك."],
  bn: ["পেমেন্ট লিংক কোড","payments.paymate.et/pay/…-এর শেষের কোডটি","ঐচ্ছিক। PayMate পোর্টালের Payment links-এ আপনার তৈরি করা একটি পেমেন্ট লিংক: এর কোড বা চেকআউট URL পেস্ট করুন। “সংযোগ পরীক্ষা করুন” দেখে নেয় লিংকটি সক্রিয় কিনা। চেকআউট আগের মতোই আপনার API কী দিয়ে প্রতিটি অর্ডারের জন্য আলাদা সেশন খোলে।"],
  de: ["Zahlungslink-Code","Der Code am Ende von payments.paymate.et/pay/…","Optional. Ein Zahlungslink, den Sie im PayMate-Portal unter Payment links angelegt haben: Fügen Sie seinen Code oder seine Checkout-URL ein. „Verbindung testen“ prüft, ob er aktiv ist. Der Checkout öffnet weiterhin für jede Bestellung mit Ihrem API-Schlüssel eine eigene Sitzung."],
  es: ["Código del enlace de pago","El código al final de payments.paymate.et/pay/…","Opcional. Un enlace de pago que creaste en Payment links del portal de PayMate: pega su código o su URL de pago. «Probar conexión» comprueba que esté activo. El pago sigue abriendo una sesión para cada pedido con tu clave de API."],
  fr: ["Code du lien de paiement","Le code à la fin de payments.paymate.et/pay/…","Facultatif. Un lien de paiement créé dans Payment links sur le portail PayMate : collez son code ou son URL de paiement. « Tester la connexion » vérifie qu'il est actif. Le paiement continue d'ouvrir une session pour chaque commande avec votre clé API."],
  ha: ["Lambar hanyar biya","Lambar da ke ƙarshen payments.paymate.et/pay/…","Zaɓi ne. Hanyar biya (payment link) da ka ƙirƙira a ƙarƙashin Payment links a cikin shafin PayMate: liƙa lambarta ko URL ɗin biyanta. “Gwada haɗi” yana duba ko tana aiki. Wurin biya har yanzu yana buɗe zama ga kowace oda da maɓallin API ɗinka."],
  hi: ["पेमेंट लिंक कोड","payments.paymate.et/pay/… के अंत का कोड","वैकल्पिक। PayMate पोर्टल में Payment links के अंतर्गत आपके द्वारा बनाया गया पेमेंट लिंक: उसका कोड या चेकआउट URL पेस्ट करें। “कनेक्शन परीक्षण करें” जाँचता है कि वह सक्रिय है। चेकआउट अब भी आपकी API कुंजी से हर ऑर्डर के लिए अलग सत्र खोलता है।"],
  ig: ["Koodu njikọ ịkwụ ụgwọ","Koodu dị na njedebe payments.paymate.et/pay/…","Nhọrọ. Njikọ ịkwụ ụgwọ (payment link) i mepụtara n'okpuru Payment links na portal PayMate: mado koodu ya ma ọ bụ URL ịkwụ ụgwọ ya. “Nwaa njikọ” na-elele ma ọ na-arụ ọrụ. Ebe ịkwụ ụgwọ ka na-emepe nnọkọ maka iwu ọ bụla site na igodo API gị."],
  ja: ["支払いリンクのコード","payments.paymate.et/pay/… の末尾のコード","任意です。PayMate ポータルの Payment links で作成した支払いリンクのコード、またはその決済 URL を貼り付けてください。「接続テスト」で有効かどうかを確認します。決済は引き続き、注文ごとに API キーでセッションを開きます。"],
  nl: ["Betaallinkcode","De code aan het einde van payments.paymate.et/pay/…","Optioneel. Een betaallink die je in het PayMate-portaal onder Payment links hebt gemaakt: plak de code of de betaal-URL. ‘Verbinding testen’ controleert of hij actief is. De afrekenpagina opent nog steeds voor elke bestelling een eigen sessie met je API-sleutel."],
  sw: ["Msimbo wa kiungo cha malipo","Msimbo ulio mwishoni mwa payments.paymate.et/pay/…","Hiari. Kiungo cha malipo ulichounda chini ya Payment links kwenye tovuti ya PayMate: bandika msimbo wake au URL yake ya malipo. “Jaribu muunganisho” hukagua kama kiko hai. Malipo bado hufungua kipindi kwa kila agizo kwa kutumia ufunguo wako wa API."],
  tr: ["Ödeme bağlantısı kodu","payments.paymate.et/pay/… adresinin sonundaki kod","İsteğe bağlı. PayMate portalında Payment links altında oluşturduğunuz bir ödeme bağlantısı: kodunu veya ödeme URL'sini yapıştırın. “Bağlantıyı test et” etkin olup olmadığını kontrol eder. Ödeme sayfası yine her sipariş için API anahtarınızla ayrı bir oturum açar."],
  xh: ["Ikhowudi yekhonkco lokuhlawula","Ikhowudi esekupheleni kwe-payments.paymate.et/pay/…","Ayinyanzelekanga. Ikhonkco lokuhlawula (payment link) olenzileyo phantsi kwe-Payment links kwiphotali ye-PayMate: ncamathisela ikhowudi yalo okanye i-URL yalo yokuhlawula. “Vavanya uqhagamshelo” lujonga ukuba liyasebenza. Ukuhlawula kusavula iseshoni kwiodolo nganye ngesitshixo sakho se-API."],
  yo: ["Kóòdù ìjápọ̀ ìsanwó","Kóòdù tó wà ní ìparí payments.paymate.et/pay/…","Àṣàyàn ni. Ìjápọ̀ ìsanwó (payment link) tí o ṣẹ̀dá lábẹ́ Payment links nínú pọ́tà PayMate: lẹ kóòdù rẹ̀ tàbí URL ìsanwó rẹ̀. “Dán ìsopọ̀ wò” máa ń ṣàyẹ̀wò bóyá ó ń ṣiṣẹ́. Ibi ìsanwó ṣì máa ń ṣí ìpàdé fún ìpàṣẹ kọ̀ọ̀kan pẹ̀lú kọ́kọ́rọ́ API rẹ."],
  zh: ["付款链接代码","payments.paymate.et/pay/… 末尾的代码","可选。你在 PayMate 门户的 Payment links 中创建的付款链接：粘贴其代码或结账 URL。“测试连接”会检查它是否有效。结账仍会使用你的 API 密钥为每个订单单独打开会话。"],
  zu: ["Ikhodi yesixhumanisi sokukhokha","Ikhodi esekugcineni kwe-payments.paymate.et/pay/…","Kuyazikhethela. Isixhumanisi sokukhokha (payment link) osenze ngaphansi kwe-Payment links kuphothali ye-PayMate: namathisela ikhodi yaso noma i-URL yaso yokukhokha. “Hlola uxhumano” luhlola ukuthi siyasebenza yini. Ukukhokha kusavula iseshini ye-oda ngalinye ngokhiye wakho we-API."],
};

/** Removes one key, and the objects above it that it leaves empty. */
function deleteMessage(messages, key) {
  const parts = key.split(".");
  const trail = [messages];
  for (const part of parts.slice(0, -1)) {
    const next = trail.at(-1)[part];
    if (!next || typeof next !== "object" || Array.isArray(next)) return false;
    trail.push(next);
  }
  if (!(parts.at(-1) in trail.at(-1))) return false;
  delete trail.at(-1)[parts.at(-1)];
  for (let depth = parts.length - 2; depth >= 0; depth -= 1) {
    if (Object.keys(trail[depth + 1]).length > 0) break;
    delete trail[depth][parts[depth]];
  }
  return true;
}

function nodeAt(messages, path) {
  return path
    .split(".")
    .reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), messages);
}

/** Lays an object's keys out in English's order; keys English lacks go last. */
function orderLike(target, reference) {
  if (!target || typeof target !== "object" || !reference || typeof reference !== "object") return target;
  const ordered = {};
  for (const key of Object.keys(reference)) {
    if (key in target) ordered[key] = orderLike(target[key], reference[key]);
  }
  for (const key of Object.keys(target)) {
    if (!(key in ordered)) ordered[key] = target[key];
  }
  return ordered;
}

const enDocument = JSON.parse(await readFile("locales/en.json", "utf8"));
const en = flattenMessages(enDocument);
for (const key of [...WRITTEN, ...KEPT, ...LINK]) {
  if (typeof en[key] !== "string") throw new Error(`en.json has no ${key}`);
}
for (const key of REMOVED) {
  if (key in en) throw new Error(`en.json still has ${key}, which this script removes`);
}

for (const locale of LOCALES) {
  const strings = T[locale];
  if (
    !strings ||
    strings.written.length !== WRITTEN.length ||
    strings.kept.length !== KEPT.length ||
    LINK_T[locale]?.length !== LINK.length
  ) {
    throw new Error(`${locale}: strings do not line up with the keys`);
  }
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  const existing = flattenMessages(document);

  let removed = 0;
  for (const key of REMOVED) if (deleteMessage(document, key)) removed += 1;

  const write = (key, value) => {
    if (messageContract(en[key]) !== messageContract(value)) {
      throw new Error(`${locale} ${key} changes the message's arguments: ${value}`);
    }
    setMessage(document, key, value);
  };
  WRITTEN.forEach((key, index) => write(key, strings.written[index]));
  LINK.forEach((key, index) => write(key, LINK_T[locale][index]));
  // A translation already there is the reviewed one; only a missing one is filled.
  KEPT.forEach((key, index) => {
    if (typeof existing[key] !== "string") write(key, strings.kept[index]);
  });

  // The card's keys in English's order, so the locale reads like en.json.
  const parent = nodeAt(document, "admin.settings.payment");
  parent.paymate = orderLike(parent.paymate, nodeAt(enDocument, "admin.settings.payment.paymate"));

  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}: ${WRITTEN.length + LINK.length} written, ${removed} removed`);
}
