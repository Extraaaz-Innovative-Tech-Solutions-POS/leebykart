import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the Steadfast courier (Part C of the BD integrations plan) in all
 * eighteen languages — its card in Settings → Shipping, the carrier pin in
 * automatic shipping, the consignment wording on the order's Shipments panel,
 * and the vendor's own Steadfast keys. `originNotSupported` is rewritten to
 * name the carrier and the country, now that two carriers are tied to one.
 * Run once: `node scripts/i18n/add-steadfast-keys.mjs`.
 */

const CARRIERS = "admin.settings.shipping.carriers.";
const STEADFAST = `${CARRIERS}steadfast.`;
const AUTOMATION = "admin.settings.shipping.automation.";
const COURIER = "admin.orderDetails.courier.";
const VENDOR = "vendor.carrierAccount.steadfast.";

const PATHS = {
  originNotSupported: `${CARRIERS}originNotSupported`,
  description: `${STEADFAST}description`,
  panelNote: `${STEADFAST}panelNote`,
  apiKey: `${STEADFAST}apiKey`,
  secretKey: `${STEADFAST}secretKey`,
  charges: `${STEADFAST}charges`,
  insideDhaka: `${STEADFAST}insideDhaka`,
  outsideDhaka: `${STEADFAST}outsideDhaka`,
  chargesHint: `${STEADFAST}chargesHint`,
  deliveryType: `${STEADFAST}deliveryType`,
  deliveryHome: `${STEADFAST}deliveryHome`,
  deliveryPoint: `${STEADFAST}deliveryPoint`,
  deliveryTypeHint: `${STEADFAST}deliveryTypeHint`,
  webhookToken: `${STEADFAST}webhookToken`,
  generateToken: `${STEADFAST}generateToken`,
  copyToken: `${STEADFAST}copyToken`,
  tokenCopied: `${STEADFAST}tokenCopied`,
  copyFailed: `${STEADFAST}copyFailed`,
  webhookHint: `${STEADFAST}webhookHint`,
  automationCarrier: `${AUTOMATION}carrier`,
  automationCarrierAuto: `${AUTOMATION}carrierAuto`,
  automationCarrierHint: `${AUTOMATION}carrierHint`,
  automationSummaryCarrier: `${AUTOMATION}summary.carrier`,
  courierCarrier: `${COURIER}carrier`,
  bookConsignment: `${COURIER}bookConsignment`,
  consignmentBooked: `${COURIER}consignmentBooked`,
  voidConsignment: `${COURIER}voidConsignment`,
  voidConsignmentTitle: `${COURIER}voidConsignmentTitle`,
  voidConsignmentConfirm: `${COURIER}voidConsignmentConfirm`,
  voidConsignmentAction: `${COURIER}voidConsignmentAction`,
  keepConsignment: `${COURIER}keepConsignment`,
  vendorApiKey: `${VENDOR}apiKey`,
  vendorSecretKey: `${VENDOR}secretKey`,
  vendorKeysHint: `${VENDOR}keysHint`,
};

const T = {
  en: {
    originNotSupported:
      "{carrier} only dispatches from {country}. Set your ship-from country to {country} to use it.",
    description:
      "Bangladeshi courier: home and point delivery, with cash on delivery across the country.",
    panelNote:
      "Steadfast prints no labels and cannot be cancelled through its API. Storify prints the label for each parcel you book, and a consignment you cancel here must also be cancelled in the Steadfast panel.",
    apiKey: "API key",
    secretKey: "Secret key",
    charges: "Delivery charges",
    insideDhaka: "Inside Dhaka",
    outsideDhaka: "Outside Dhaka",
    chargesHint:
      "Steadfast has no rate API, so these are the price you see when booking and the shipping cost on your books. Leave blank for 0.",
    deliveryType: "Default delivery",
    deliveryHome: "Home delivery",
    deliveryPoint: "Point delivery",
    deliveryTypeHint:
      "Point delivery leaves the parcel at a Steadfast point for the customer to collect.",
    webhookToken: "Webhook token (Bearer)",
    generateToken: "Generate token",
    copyToken: "Copy token",
    tokenCopied: "Token copied",
    copyFailed: "Could not copy the token",
    webhookHint:
      "In the Steadfast panel, enter the webhook URL below and this token as its Bearer token. Updates without it are rejected. A new token replaces the old one once you save.",
    automationCarrier: "Carrier",
    automationCarrierAuto: "Choose automatically",
    automationCarrierHint:
      "Automatic uses the first carrier that serves the parcel's route, putting a domestic courier first. Pick one to always use it; a parcel it cannot carry is left for you to send by hand.",
    automationSummaryCarrier: "Ships with {carrier}.",
    courierCarrier: "Carrier",
    bookConsignment: "Book consignment",
    consignmentBooked: "Consignment booked",
    voidConsignment: "Cancel consignment",
    voidConsignmentTitle: "Cancel this consignment?",
    voidConsignmentConfirm:
      "Storify stops tracking it, and its cost comes off the books if the courier has not collected it yet. The courier has no API to cancel it, so cancel it in the courier's own panel too.",
    voidConsignmentAction: "Yes, cancel consignment",
    keepConsignment: "Keep consignment",
    vendorApiKey: "API key",
    vendorSecretKey: "Secret key",
    vendorKeysHint:
      "From your Steadfast panel. Parcels you book are charged to your Steadfast account, and it pays you the cash it collects.",
  },
  bn: {
    originNotSupported:
      "{carrier} শুধু {country} থেকে পাঠায়। এটি ব্যবহার করতে আপনার পাঠানোর দেশ {country} করুন।",
    description:
      "বাংলাদেশি কুরিয়ার: সারা দেশে হোম ও পয়েন্ট ডেলিভারি, ক্যাশ অন ডেলিভারিসহ।",
    panelNote:
      "Steadfast কোনো লেবেল দেয় না এবং এর API দিয়ে বাতিল করা যায় না। বুক করা প্রতিটি পার্সেলের লেবেল Storify প্রিন্ট করে, আর এখানে বাতিল করা কনসাইনমেন্ট Steadfast প্যানেল থেকেও বাতিল করতে হবে।",
    apiKey: "API কী",
    secretKey: "সিক্রেট কী",
    charges: "ডেলিভারি চার্জ",
    insideDhaka: "ঢাকার ভেতরে",
    outsideDhaka: "ঢাকার বাইরে",
    chargesHint:
      "Steadfast-এর কোনো রেট API নেই, তাই বুক করার সময় এগুলোই দাম হিসেবে দেখায় এবং হিসাবে শিপিং খরচ হিসেবে যায়। ফাঁকা রাখলে 0।",
    deliveryType: "ডিফল্ট ডেলিভারি",
    deliveryHome: "হোম ডেলিভারি",
    deliveryPoint: "পয়েন্ট ডেলিভারি",
    deliveryTypeHint:
      "পয়েন্ট ডেলিভারিতে পার্সেল একটি Steadfast পয়েন্টে থাকে, গ্রাহক সেখান থেকে সংগ্রহ করেন।",
    webhookToken: "ওয়েবহুক টোকেন (Bearer)",
    generateToken: "টোকেন তৈরি করুন",
    copyToken: "টোকেন কপি করুন",
    tokenCopied: "টোকেন কপি হয়েছে",
    copyFailed: "টোকেন কপি করা যায়নি",
    webhookHint:
      "Steadfast প্যানেলে নিচের ওয়েবহুক URL দিন এবং এই টোকেনটি Bearer টোকেন হিসেবে দিন। এটি ছাড়া আসা আপডেট বাতিল হয়। সংরক্ষণ করলে নতুন টোকেন পুরোনোটির জায়গা নেয়।",
    automationCarrier: "ক্যারিয়ার",
    automationCarrierAuto: "স্বয়ংক্রিয়ভাবে বাছাই করুন",
    automationCarrierHint:
      "স্বয়ংক্রিয় হলে পার্সেলের রুটে চলে এমন প্রথম ক্যারিয়ার ব্যবহার হয়, দেশীয় কুরিয়ার আগে। সবসময় একটি ব্যবহার করতে সেটি বাছাই করুন; যে পার্সেল সেটি নিতে পারে না, তা আপনাকে হাতে পাঠাতে হবে।",
    automationSummaryCarrier: "{carrier} দিয়ে পাঠানো হয়।",
    courierCarrier: "ক্যারিয়ার",
    bookConsignment: "কনসাইনমেন্ট বুক করুন",
    consignmentBooked: "কনসাইনমেন্ট বুক হয়েছে",
    voidConsignment: "কনসাইনমেন্ট বাতিল করুন",
    voidConsignmentTitle: "এই কনসাইনমেন্ট বাতিল করবেন?",
    voidConsignmentConfirm:
      "Storify এটি ট্র্যাক করা বন্ধ করবে, আর কুরিয়ার এখনো না নিয়ে থাকলে এর খরচ হিসাব থেকে বাদ যাবে। কুরিয়ারের বাতিল করার API নেই, তাই কুরিয়ারের নিজের প্যানেল থেকেও বাতিল করুন।",
    voidConsignmentAction: "হ্যাঁ, কনসাইনমেন্ট বাতিল করুন",
    keepConsignment: "কনসাইনমেন্ট রাখুন",
    vendorApiKey: "API কী",
    vendorSecretKey: "সিক্রেট কী",
    vendorKeysHint:
      "আপনার Steadfast প্যানেল থেকে নিন। আপনি যে পার্সেল বুক করবেন তার চার্জ আপনার Steadfast অ্যাকাউন্টে যাবে, আর সংগ্রহ করা ক্যাশ Steadfast আপনাকেই দেবে।",
  },
  af: {
    originNotSupported:
      "{carrier} stuur net vanuit {country}. Stel jou versendingsland op {country} om dit te gebruik.",
    description:
      "Bangladesjiese koerier: tuis- en puntaflewering, met kontant by aflewering regoor die land.",
    panelNote:
      "Steadfast druk geen etikette nie en kan nie deur sy API gekanselleer word nie. Storify druk die etiket vir elke pakkie wat jy bespreek, en 'n besending wat jy hier kanselleer, moet ook in die Steadfast-paneel gekanselleer word.",
    apiKey: "API-sleutel",
    secretKey: "Geheime sleutel",
    charges: "Afleweringskoste",
    insideDhaka: "Binne Dhaka",
    outsideDhaka: "Buite Dhaka",
    chargesHint:
      "Steadfast het geen tarief-API nie, dus is dit die prys wat jy sien wanneer jy bespreek en die versendingskoste in jou boeke. Laat leeg vir 0.",
    deliveryType: "Verstekaflewering",
    deliveryHome: "Tuisaflewering",
    deliveryPoint: "Puntaflewering",
    deliveryTypeHint:
      "Met puntaflewering bly die pakkie by 'n Steadfast-punt waar die klant dit afhaal.",
    webhookToken: "Webhook-token (Bearer)",
    generateToken: "Skep token",
    copyToken: "Kopieer token",
    tokenCopied: "Token gekopieer",
    copyFailed: "Kon nie die token kopieer nie",
    webhookHint:
      "Voer in die Steadfast-paneel die webhook-URL hieronder in en hierdie token as sy Bearer-token. Opdaterings daarsonder word geweier. 'n Nuwe token vervang die oue sodra jy stoor.",
    automationCarrier: "Draer",
    automationCarrierAuto: "Kies outomaties",
    automationCarrierHint:
      "Outomaties gebruik die eerste draer wat die pakkie se roete bedien, met 'n plaaslike koerier eerste. Kies een om dit altyd te gebruik; 'n pakkie wat dit nie kan dra nie, stuur jy self.",
    automationSummaryCarrier: "Stuur met {carrier}.",
    courierCarrier: "Draer",
    bookConsignment: "Bespreek besending",
    consignmentBooked: "Besending bespreek",
    voidConsignment: "Kanselleer besending",
    voidConsignmentTitle: "Kanselleer hierdie besending?",
    voidConsignmentConfirm:
      "Storify hou op om dit na te spoor, en die koste word uit die boeke gehaal as die koerier dit nog nie afgehaal het nie. Die koerier het geen API om dit te kanselleer nie, so kanselleer dit ook in die koerier se eie paneel.",
    voidConsignmentAction: "Ja, kanselleer besending",
    keepConsignment: "Hou besending",
    vendorApiKey: "API-sleutel",
    vendorSecretKey: "Geheime sleutel",
    vendorKeysHint:
      "Van jou Steadfast-paneel. Pakkies wat jy bespreek, word teen jou Steadfast-rekening gehef, en dit betaal die kontant wat dit invorder aan jou.",
  },
  ar: {
    originNotSupported:
      "تشحن {carrier} من {country} فقط. اجعل بلد الإرسال {country} لاستخدامها.",
    description:
      "شركة توصيل بنغلاديشية: توصيل إلى المنزل أو إلى نقطة استلام، مع الدفع عند الاستلام في جميع أنحاء البلاد.",
    panelNote:
      "لا تطبع Steadfast ملصقات ولا يمكن الإلغاء عبر واجهتها البرمجية. تطبع Storify الملصق لكل طرد تحجزه، والشحنة التي تلغيها هنا يجب إلغاؤها أيضًا من لوحة Steadfast.",
    apiKey: "مفتاح API",
    secretKey: "المفتاح السري",
    charges: "رسوم التوصيل",
    insideDhaka: "داخل دكا",
    outsideDhaka: "خارج دكا",
    chargesHint:
      "لا توفر Steadfast واجهة برمجية للأسعار، لذا هذه هي السعر الذي تراه عند الحجز وتكلفة الشحن في حساباتك. اتركه فارغًا ليكون 0.",
    deliveryType: "التوصيل الافتراضي",
    deliveryHome: "توصيل إلى المنزل",
    deliveryPoint: "توصيل إلى نقطة",
    deliveryTypeHint:
      "في التوصيل إلى نقطة يبقى الطرد في نقطة Steadfast ليستلمه العميل منها.",
    webhookToken: "رمز Webhook (Bearer)",
    generateToken: "إنشاء رمز",
    copyToken: "نسخ الرمز",
    tokenCopied: "تم نسخ الرمز",
    copyFailed: "تعذّر نسخ الرمز",
    webhookHint:
      "في لوحة Steadfast، أدخل عنوان Webhook أدناه وهذا الرمز كرمز Bearer. تُرفض التحديثات التي لا تحمله. يحل الرمز الجديد محل القديم عند الحفظ.",
    automationCarrier: "شركة الشحن",
    automationCarrierAuto: "اختيار تلقائي",
    automationCarrierHint:
      "يستخدم الاختيار التلقائي أول شركة شحن تخدم مسار الطرد، مع تقديم شركة التوصيل المحلية. اختر واحدة لاستخدامها دائمًا؛ والطرد الذي لا تستطيع نقله ترسله أنت يدويًا.",
    automationSummaryCarrier: "يشحن عبر {carrier}.",
    courierCarrier: "شركة الشحن",
    bookConsignment: "حجز الشحنة",
    consignmentBooked: "تم حجز الشحنة",
    voidConsignment: "إلغاء الشحنة",
    voidConsignmentTitle: "إلغاء هذه الشحنة؟",
    voidConsignmentConfirm:
      "ستتوقف Storify عن تتبعها، وتُحذف تكلفتها من الحسابات إن لم تستلمها شركة التوصيل بعد. لا تملك شركة التوصيل واجهة برمجية للإلغاء، لذا ألغها أيضًا من لوحتها.",
    voidConsignmentAction: "نعم، ألغِ الشحنة",
    keepConsignment: "الإبقاء على الشحنة",
    vendorApiKey: "مفتاح API",
    vendorSecretKey: "المفتاح السري",
    vendorKeysHint:
      "من لوحة Steadfast الخاصة بك. تُحتسب الطرود التي تحجزها على حسابك في Steadfast، وتدفع لك المبالغ النقدية التي تحصّلها.",
  },
  de: {
    originNotSupported:
      "{carrier} versendet nur aus {country}. Stellen Sie das Land Ihrer Absenderadresse auf {country}, um es zu nutzen.",
    description:
      "Kurierdienst aus Bangladesch: Haus- und Point-Zustellung mit Nachnahme im ganzen Land.",
    panelNote:
      "Steadfast druckt keine Etiketten und lässt sich nicht über seine API stornieren. Storify druckt das Etikett für jedes gebuchte Paket, und eine hier stornierte Sendung muss auch im Steadfast-Panel storniert werden.",
    apiKey: "API-Schlüssel",
    secretKey: "Geheimer Schlüssel",
    charges: "Zustellgebühren",
    insideDhaka: "Innerhalb Dhakas",
    outsideDhaka: "Außerhalb Dhakas",
    chargesHint:
      "Steadfast hat keine Tarif-API, daher sind dies der Preis beim Buchen und die Versandkosten in Ihrer Buchhaltung. Leer bedeutet 0.",
    deliveryType: "Standardzustellung",
    deliveryHome: "Hauszustellung",
    deliveryPoint: "Point-Zustellung",
    deliveryTypeHint:
      "Bei der Point-Zustellung bleibt das Paket an einem Steadfast-Point, wo der Kunde es abholt.",
    webhookToken: "Webhook-Token (Bearer)",
    generateToken: "Token erzeugen",
    copyToken: "Token kopieren",
    tokenCopied: "Token kopiert",
    copyFailed: "Token konnte nicht kopiert werden",
    webhookHint:
      "Tragen Sie im Steadfast-Panel die Webhook-URL unten ein und dieses Token als Bearer-Token. Updates ohne das Token werden abgelehnt. Ein neues Token ersetzt das alte, sobald Sie speichern.",
    automationCarrier: "Versanddienstleister",
    automationCarrierAuto: "Automatisch wählen",
    automationCarrierHint:
      "Automatisch nimmt den ersten Versanddienstleister, der die Route des Pakets bedient, einen inländischen Kurier zuerst. Wählen Sie einen, um immer ihn zu nutzen; ein Paket, das er nicht befördern kann, versenden Sie dann von Hand.",
    automationSummaryCarrier: "Versand mit {carrier}.",
    courierCarrier: "Versanddienstleister",
    bookConsignment: "Sendung buchen",
    consignmentBooked: "Sendung gebucht",
    voidConsignment: "Sendung stornieren",
    voidConsignmentTitle: "Diese Sendung stornieren?",
    voidConsignmentConfirm:
      "Storify verfolgt sie nicht mehr, und ihre Kosten werden ausgebucht, wenn der Kurier sie noch nicht abgeholt hat. Der Kurier hat keine API zum Stornieren, stornieren Sie sie also auch im Panel des Kuriers.",
    voidConsignmentAction: "Ja, Sendung stornieren",
    keepConsignment: "Sendung behalten",
    vendorApiKey: "API-Schlüssel",
    vendorSecretKey: "Geheimer Schlüssel",
    vendorKeysHint:
      "Aus Ihrem Steadfast-Panel. Gebuchte Pakete werden Ihrem Steadfast-Konto berechnet, und das eingezogene Bargeld zahlt Steadfast an Sie aus.",
  },
  es: {
    originNotSupported:
      "{carrier} solo envía desde {country}. Configura {country} como país de origen para usarlo.",
    description:
      "Mensajería de Bangladés: entrega a domicilio y en punto de recogida, con pago contra reembolso en todo el país.",
    panelNote:
      "Steadfast no imprime etiquetas y no se puede cancelar a través de su API. Storify imprime la etiqueta de cada paquete que reservas, y un envío que canceles aquí también debe cancelarse en el panel de Steadfast.",
    apiKey: "Clave de API",
    secretKey: "Clave secreta",
    charges: "Tarifas de entrega",
    insideDhaka: "Dentro de Daca",
    outsideDhaka: "Fuera de Daca",
    chargesHint:
      "Steadfast no tiene API de tarifas, así que estas son el precio que ves al reservar y el coste de envío en tus cuentas. Déjalo vacío para 0.",
    deliveryType: "Entrega predeterminada",
    deliveryHome: "Entrega a domicilio",
    deliveryPoint: "Entrega en punto",
    deliveryTypeHint:
      "Con la entrega en punto, el paquete se queda en un punto de Steadfast para que el cliente lo recoja.",
    webhookToken: "Token del webhook (Bearer)",
    generateToken: "Generar token",
    copyToken: "Copiar token",
    tokenCopied: "Token copiado",
    copyFailed: "No se pudo copiar el token",
    webhookHint:
      "En el panel de Steadfast, introduce la URL del webhook de abajo y este token como su token Bearer. Las actualizaciones sin él se rechazan. Un token nuevo sustituye al anterior en cuanto guardas.",
    automationCarrier: "Transportista",
    automationCarrierAuto: "Elegir automáticamente",
    automationCarrierHint:
      "La opción automática usa el primer transportista que cubre la ruta del paquete, con la mensajería nacional primero. Elige uno para usarlo siempre; un paquete que no pueda llevar lo envías tú a mano.",
    automationSummaryCarrier: "Envía con {carrier}.",
    courierCarrier: "Transportista",
    bookConsignment: "Reservar envío",
    consignmentBooked: "Envío reservado",
    voidConsignment: "Cancelar envío",
    voidConsignmentTitle: "¿Cancelar este envío?",
    voidConsignmentConfirm:
      "Storify deja de rastrearlo y su coste sale de las cuentas si el mensajero aún no lo ha recogido. El mensajero no tiene API para cancelarlo, así que cancélalo también en su propio panel.",
    voidConsignmentAction: "Sí, cancelar envío",
    keepConsignment: "Mantener envío",
    vendorApiKey: "Clave de API",
    vendorSecretKey: "Clave secreta",
    vendorKeysHint:
      "Desde tu panel de Steadfast. Los paquetes que reserves se cobran a tu cuenta de Steadfast, y te paga a ti el efectivo que cobra.",
  },
  fr: {
    originNotSupported:
      "{carrier} n’expédie que depuis {country}. Définissez {country} comme pays d’expédition pour l’utiliser.",
    description:
      "Coursier du Bangladesh : livraison à domicile ou en point relais, avec paiement à la livraison dans tout le pays.",
    panelNote:
      "Steadfast n’imprime pas d’étiquettes et ne peut pas être annulé via son API. Storify imprime l’étiquette de chaque colis réservé, et un envoi annulé ici doit aussi être annulé dans le panneau Steadfast.",
    apiKey: "Clé API",
    secretKey: "Clé secrète",
    charges: "Frais de livraison",
    insideDhaka: "Dans Dacca",
    outsideDhaka: "Hors de Dacca",
    chargesHint:
      "Steadfast n’a pas d’API de tarifs : ces montants sont le prix affiché à la réservation et le coût d’expédition dans vos comptes. Laissez vide pour 0.",
    deliveryType: "Livraison par défaut",
    deliveryHome: "Livraison à domicile",
    deliveryPoint: "Livraison en point relais",
    deliveryTypeHint:
      "En point relais, le colis reste dans un point Steadfast où le client vient le retirer.",
    webhookToken: "Jeton du webhook (Bearer)",
    generateToken: "Générer un jeton",
    copyToken: "Copier le jeton",
    tokenCopied: "Jeton copié",
    copyFailed: "Impossible de copier le jeton",
    webhookHint:
      "Dans le panneau Steadfast, saisissez l’URL du webhook ci-dessous et ce jeton comme jeton Bearer. Les mises à jour sans lui sont refusées. Un nouveau jeton remplace l’ancien dès l’enregistrement.",
    automationCarrier: "Transporteur",
    automationCarrierAuto: "Choisir automatiquement",
    automationCarrierHint:
      "Le mode automatique prend le premier transporteur qui dessert le trajet du colis, un coursier national en premier. Choisissez-en un pour toujours l’utiliser ; un colis qu’il ne peut pas transporter est à envoyer à la main.",
    automationSummaryCarrier: "Expédie avec {carrier}.",
    courierCarrier: "Transporteur",
    bookConsignment: "Réserver l’envoi",
    consignmentBooked: "Envoi réservé",
    voidConsignment: "Annuler l’envoi",
    voidConsignmentTitle: "Annuler cet envoi ?",
    voidConsignmentConfirm:
      "Storify cesse de le suivre, et son coût sort des comptes si le coursier ne l’a pas encore enlevé. Le coursier n’a pas d’API d’annulation : annulez-le aussi dans son propre panneau.",
    voidConsignmentAction: "Oui, annuler l’envoi",
    keepConsignment: "Garder l’envoi",
    vendorApiKey: "Clé API",
    vendorSecretKey: "Clé secrète",
    vendorKeysHint:
      "Depuis votre panneau Steadfast. Les colis que vous réservez sont facturés à votre compte Steadfast, qui vous reverse l’argent encaissé.",
  },
  ha: {
    originNotSupported:
      "{carrier} yana aika kaya daga {country} kawai. Saita ƙasar asalin jigilarka zuwa {country} don amfani da shi.",
    description:
      "Kamfanin isarwa na Bangladesh: isarwa zuwa gida ko wurin karɓa, tare da biyan kuɗi a lokacin karɓa a duk faɗin ƙasar.",
    panelNote:
      "Steadfast ba ya buga lakabai kuma ba za a iya soke shi ta API ɗinsa ba. Storify yana buga lakabin kowane fakitin da ka yi rajista, kuma kayan da ka soke a nan dole a soke su a dashboard ɗin Steadfast ma.",
    apiKey: "Maɓallin API",
    secretKey: "Maɓallin sirri",
    charges: "Kuɗin isarwa",
    insideDhaka: "Cikin Dhaka",
    outsideDhaka: "Wajen Dhaka",
    chargesHint:
      "Steadfast ba shi da API na farashi, don haka waɗannan su ne farashin da kake gani lokacin rajista da kuɗin jigila a cikin lissafinka. Bar shi babu komai don 0.",
    deliveryType: "Isarwa ta asali",
    deliveryHome: "Isarwa zuwa gida",
    deliveryPoint: "Isarwa zuwa wurin karɓa",
    deliveryTypeHint:
      "A isarwa zuwa wurin karɓa, fakitin yana zama a wurin Steadfast inda abokin ciniki zai karɓa.",
    webhookToken: "Alamar webhook (Bearer)",
    generateToken: "Ƙirƙiri alama",
    copyToken: "Kwafi alama",
    tokenCopied: "An kwafi alamar",
    copyFailed: "Ba a iya kwafin alamar ba",
    webhookHint:
      "A dashboard ɗin Steadfast, shigar da URL na webhook da ke ƙasa da wannan alamar a matsayin alamar Bearer. Ana ƙin sabuntawa da ba su ɗauke da ita ba. Sabuwar alama tana maye gurbin tsohuwar da zarar ka adana.",
    automationCarrier: "Kamfanin jigila",
    automationCarrierAuto: "Zaɓa ta atomatik",
    automationCarrierHint:
      "Zaɓi ta atomatik yana amfani da kamfanin jigila na farko da ke hidimar hanyar fakitin, kamfanin cikin gida tukuna. Zaɓi ɗaya don amfani da shi koyaushe; fakitin da ba zai iya ɗauka ba za ka aika da hannu.",
    automationSummaryCarrier: "Ana aikawa da {carrier}.",
    courierCarrier: "Kamfanin jigila",
    bookConsignment: "Yi rajistar kaya",
    consignmentBooked: "An yi rajistar kaya",
    voidConsignment: "Soke kaya",
    voidConsignmentTitle: "Ka soke wannan kaya?",
    voidConsignmentConfirm:
      "Storify zai daina bin sa, kuma za a cire kuɗinsa daga lissafi idan mai isarwa bai ɗauke shi ba tukuna. Mai isarwa ba shi da API na sokewa, don haka ka soke shi a dashboard ɗinsa ma.",
    voidConsignmentAction: "E, soke kaya",
    keepConsignment: "Riƙe kaya",
    vendorApiKey: "Maɓallin API",
    vendorSecretKey: "Maɓallin sirri",
    vendorKeysHint:
      "Daga dashboard ɗinka na Steadfast. Ana cajin fakitin da ka yi rajista a asusunka na Steadfast, kuma yana biyan ka kuɗin da ya karɓa.",
  },
  hi: {
    originNotSupported:
      "{carrier} केवल {country} से भेजता है। इसका उपयोग करने के लिए अपना भेजने वाला देश {country} सेट करें।",
    description:
      "बांग्लादेशी कूरियर: पूरे देश में होम और पॉइंट डिलीवरी, कैश ऑन डिलीवरी के साथ।",
    panelNote:
      "Steadfast लेबल नहीं छापता और इसके API से रद्द नहीं किया जा सकता। आपके बुक किए हर पार्सल का लेबल Storify छापता है, और यहाँ रद्द किया गया कंसाइनमेंट Steadfast पैनल में भी रद्द करना होगा।",
    apiKey: "API कुंजी",
    secretKey: "सीक्रेट कुंजी",
    charges: "डिलीवरी शुल्क",
    insideDhaka: "ढाका के अंदर",
    outsideDhaka: "ढाका के बाहर",
    chargesHint:
      "Steadfast का कोई रेट API नहीं है, इसलिए बुक करते समय यही कीमत दिखती है और आपके खातों में यही शिपिंग लागत जाती है। 0 के लिए खाली छोड़ें।",
    deliveryType: "डिफ़ॉल्ट डिलीवरी",
    deliveryHome: "होम डिलीवरी",
    deliveryPoint: "पॉइंट डिलीवरी",
    deliveryTypeHint:
      "पॉइंट डिलीवरी में पार्सल Steadfast पॉइंट पर रहता है, जहाँ से ग्राहक उसे लेता है।",
    webhookToken: "Webhook टोकन (Bearer)",
    generateToken: "टोकन बनाएँ",
    copyToken: "टोकन कॉपी करें",
    tokenCopied: "टोकन कॉपी हो गया",
    copyFailed: "टोकन कॉपी नहीं हो सका",
    webhookHint:
      "Steadfast पैनल में नीचे दिया webhook URL और यह टोकन उसके Bearer टोकन के रूप में डालें। इसके बिना आने वाले अपडेट अस्वीकार होते हैं। सेव करते ही नया टोकन पुराने की जगह ले लेता है।",
    automationCarrier: "कैरियर",
    automationCarrierAuto: "अपने-आप चुनें",
    automationCarrierHint:
      "अपने-आप चुनने पर पार्सल के रूट पर चलने वाला पहला कैरियर लिया जाता है, घरेलू कूरियर पहले। हमेशा एक ही इस्तेमाल करने के लिए उसे चुनें; जो पार्सल वह नहीं ले जा सकता, उसे आप हाथ से भेजेंगे।",
    automationSummaryCarrier: "{carrier} से भेजता है।",
    courierCarrier: "कैरियर",
    bookConsignment: "कंसाइनमेंट बुक करें",
    consignmentBooked: "कंसाइनमेंट बुक हो गया",
    voidConsignment: "कंसाइनमेंट रद्द करें",
    voidConsignmentTitle: "यह कंसाइनमेंट रद्द करें?",
    voidConsignmentConfirm:
      "Storify इसे ट्रैक करना बंद कर देगा, और अगर कूरियर ने इसे अभी तक नहीं उठाया है तो इसकी लागत खातों से हट जाएगी। कूरियर के पास रद्द करने का API नहीं है, इसलिए इसे कूरियर के अपने पैनल में भी रद्द करें।",
    voidConsignmentAction: "हाँ, कंसाइनमेंट रद्द करें",
    keepConsignment: "कंसाइनमेंट रखें",
    vendorApiKey: "API कुंजी",
    vendorSecretKey: "सीक्रेट कुंजी",
    vendorKeysHint:
      "आपके Steadfast पैनल से। आपके बुक किए पार्सल का शुल्क आपके Steadfast खाते से लगता है, और वसूला गया कैश वह आपको देता है।",
  },
  ig: {
    originNotSupported:
      "{carrier} na-ezipụ naanị site na {country}. Tọọ mba mbupu gị ka ọ bụrụ {country} iji jiri ya.",
    description:
      "Onye nnyefe Bangladesh: nnyefe n'ụlọ na n'ebe nnata, ya na ịkwụ ụgwọ mgbe e nyefere n'ofe mba ahụ dum.",
    panelNote:
      "Steadfast anaghị ebipụta akara, a pụghịkwa ịkagbu ya site na API ya. Storify na-ebipụta akara maka ngwugwu ọ bụla i debanyere, a ga-akagbukwa mbupu ọ bụla i kagburu ebe a na panel Steadfast.",
    apiKey: "Igodo API",
    secretKey: "Igodo nzuzo",
    charges: "Ụgwọ nnyefe",
    insideDhaka: "N'ime Dhaka",
    outsideDhaka: "N'èzí Dhaka",
    chargesHint:
      "Steadfast enweghị API ọnụahịa, ya mere ndị a bụ ọnụahịa ị na-ahụ mgbe ị na-edebanye na ego mbupu n'akwụkwọ gị. Hapụ ya efu maka 0.",
    deliveryType: "Nnyefe ndabara",
    deliveryHome: "Nnyefe n'ụlọ",
    deliveryPoint: "Nnyefe n'ebe nnata",
    deliveryTypeHint:
      "N'nnyefe n'ebe nnata, ngwugwu ahụ na-anọ n'ebe Steadfast ka onye ahịa bịa were ya.",
    webhookToken: "Token webhook (Bearer)",
    generateToken: "Mepụta token",
    copyToken: "Detuo token",
    tokenCopied: "E detuola token",
    copyFailed: "Enweghị ike idetuo token ahụ",
    webhookHint:
      "Na panel Steadfast, tinye URL webhook dị n'okpuru na token a dịka token Bearer ya. A na-ajụ mmelite na-enweghị ya. Token ọhụrụ na-anọchi nke ochie ozugbo i chekwara.",
    automationCarrier: "Ụlọ ọrụ mbupu",
    automationCarrierAuto: "Họrọ na-akpaghị aka",
    automationCarrierHint:
      "Na-akpaghị aka na-eji ụlọ ọrụ mbupu mbụ na-eje ozi n'ụzọ ngwugwu ahụ, onye nnyefe nke obodo na mbụ. Họrọ otu iji ya mgbe niile; ngwugwu ọ na-enweghị ike ibu, ị ga-eziga ya n'aka.",
    automationSummaryCarrier: "Na-eziga site na {carrier}.",
    courierCarrier: "Ụlọ ọrụ mbupu",
    bookConsignment: "Debanye mbupu",
    consignmentBooked: "E debanyela mbupu",
    voidConsignment: "Kagbuo mbupu",
    voidConsignmentTitle: "Kagbuo mbupu a?",
    voidConsignmentConfirm:
      "Storify ga-akwụsị ịchọpụta ya, a ga-ewepụkwa ego ya n'akwụkwọ ma ọ bụrụ na onye nnyefe ewereghị ya. Onye nnyefe enweghị API ịkagbu ya, ya mere kagbuokwa ya na panel nke ya.",
    voidConsignmentAction: "Ee, kagbuo mbupu",
    keepConsignment: "Debe mbupu",
    vendorApiKey: "Igodo API",
    vendorSecretKey: "Igodo nzuzo",
    vendorKeysHint:
      "Site na panel Steadfast gị. A na-akwụ ụgwọ ngwugwu ị debanyere n'akaụntụ Steadfast gị, ọ na-akwụkwa gị ego ọ natara.",
  },
  ja: {
    originNotSupported:
      "{carrier} は {country} からのみ発送します。利用するには、出荷元の国を {country} に設定してください。",
    description:
      "バングラデシュの配送業者：全国で自宅配送と拠点受け取り、代金引換に対応。",
    panelNote:
      "Steadfast はラベルを発行せず、API からキャンセルすることもできません。予約した荷物のラベルは Storify が印刷し、ここでキャンセルした配送は Steadfast の管理画面でもキャンセルする必要があります。",
    apiKey: "API キー",
    secretKey: "シークレットキー",
    charges: "配送料",
    insideDhaka: "ダッカ市内",
    outsideDhaka: "ダッカ市外",
    chargesHint:
      "Steadfast には料金 API がないため、予約時に表示される料金と帳簿上の送料はこの金額になります。空欄は 0 として扱います。",
    deliveryType: "標準の配送方法",
    deliveryHome: "自宅配送",
    deliveryPoint: "拠点受け取り",
    deliveryTypeHint:
      "拠点受け取りでは、荷物は Steadfast の拠点に届き、お客様がそこで受け取ります。",
    webhookToken: "Webhook トークン (Bearer)",
    generateToken: "トークンを生成",
    copyToken: "トークンをコピー",
    tokenCopied: "トークンをコピーしました",
    copyFailed: "トークンをコピーできませんでした",
    webhookHint:
      "Steadfast の管理画面で、下の Webhook URL と、このトークンを Bearer トークンとして入力してください。トークンのない更新は拒否されます。新しいトークンは保存した時点で古いものと置き換わります。",
    automationCarrier: "配送業者",
    automationCarrierAuto: "自動で選択",
    automationCarrierHint:
      "自動では、荷物のルートに対応する最初の配送業者を使い、国内の配送業者を優先します。常に同じ業者を使うには選択してください。その業者が運べない荷物は手動で発送します。",
    automationSummaryCarrier: "{carrier} で発送します。",
    courierCarrier: "配送業者",
    bookConsignment: "配送を予約",
    consignmentBooked: "配送を予約しました",
    voidConsignment: "配送をキャンセル",
    voidConsignmentTitle: "この配送をキャンセルしますか？",
    voidConsignmentConfirm:
      "Storify は追跡を停止し、配送業者がまだ集荷していなければ費用を帳簿から取り消します。配送業者にはキャンセル用の API がないため、業者の管理画面でもキャンセルしてください。",
    voidConsignmentAction: "はい、配送をキャンセル",
    keepConsignment: "配送を残す",
    vendorApiKey: "API キー",
    vendorSecretKey: "シークレットキー",
    vendorKeysHint:
      "Steadfast の管理画面で確認できます。予約した荷物の料金はあなたの Steadfast アカウントに請求され、回収した代金はあなたに支払われます。",
  },
  nl: {
    originNotSupported:
      "{carrier} verzendt alleen vanuit {country}. Stel je verzendland in op {country} om het te gebruiken.",
    description:
      "Koerier uit Bangladesh: thuis- en puntbezorging, met rembours in het hele land.",
    panelNote:
      "Steadfast drukt geen labels af en kan niet via de API worden geannuleerd. Storify drukt het label af voor elk pakket dat je boekt, en een zending die je hier annuleert, moet je ook in het Steadfast-paneel annuleren.",
    apiKey: "API-sleutel",
    secretKey: "Geheime sleutel",
    charges: "Bezorgkosten",
    insideDhaka: "Binnen Dhaka",
    outsideDhaka: "Buiten Dhaka",
    chargesHint:
      "Steadfast heeft geen tarief-API, dus dit zijn de prijs die je bij het boeken ziet en de verzendkosten in je boekhouding. Laat leeg voor 0.",
    deliveryType: "Standaardbezorging",
    deliveryHome: "Thuisbezorging",
    deliveryPoint: "Puntbezorging",
    deliveryTypeHint:
      "Bij puntbezorging blijft het pakket bij een Steadfast-punt, waar de klant het ophaalt.",
    webhookToken: "Webhooktoken (Bearer)",
    generateToken: "Token genereren",
    copyToken: "Token kopiëren",
    tokenCopied: "Token gekopieerd",
    copyFailed: "Kan het token niet kopiëren",
    webhookHint:
      "Vul in het Steadfast-paneel de webhook-URL hieronder in en dit token als Bearer-token. Updates zonder token worden geweigerd. Een nieuw token vervangt het oude zodra je opslaat.",
    automationCarrier: "Vervoerder",
    automationCarrierAuto: "Automatisch kiezen",
    automationCarrierHint:
      "Automatisch neemt de eerste vervoerder die de route van het pakket bedient, een binnenlandse koerier eerst. Kies er een om die altijd te gebruiken; een pakket dat hij niet kan vervoeren, verstuur je zelf.",
    automationSummaryCarrier: "Verzendt met {carrier}.",
    courierCarrier: "Vervoerder",
    bookConsignment: "Zending boeken",
    consignmentBooked: "Zending geboekt",
    voidConsignment: "Zending annuleren",
    voidConsignmentTitle: "Deze zending annuleren?",
    voidConsignmentConfirm:
      "Storify stopt met volgen, en de kosten gaan uit de boekhouding als de koerier het pakket nog niet heeft opgehaald. De koerier heeft geen API om te annuleren, dus annuleer het ook in het eigen paneel van de koerier.",
    voidConsignmentAction: "Ja, zending annuleren",
    keepConsignment: "Zending behouden",
    vendorApiKey: "API-sleutel",
    vendorSecretKey: "Geheime sleutel",
    vendorKeysHint:
      "Uit je Steadfast-paneel. Pakketten die je boekt, worden aan je Steadfast-account gefactureerd, en het geïnde contante geld betaalt Steadfast aan jou uit.",
  },
  sw: {
    originNotSupported:
      "{carrier} husafirisha kutoka {country} pekee. Weka nchi yako ya kutuma iwe {country} ili kuitumia.",
    description:
      "Msafirishaji wa Bangladesh: uwasilishaji nyumbani na kwenye kituo, pamoja na malipo wakati wa kupokea nchi nzima.",
    panelNote:
      "Steadfast haichapishi lebo na haiwezi kughairiwa kupitia API yake. Storify huchapisha lebo ya kila kifurushi unachohifadhi, na mzigo unaoughairi hapa lazima pia ughairiwe kwenye paneli ya Steadfast.",
    apiKey: "Ufunguo wa API",
    secretKey: "Ufunguo wa siri",
    charges: "Ada za uwasilishaji",
    insideDhaka: "Ndani ya Dhaka",
    outsideDhaka: "Nje ya Dhaka",
    chargesHint:
      "Steadfast haina API ya bei, kwa hivyo hizi ndizo bei unayoona unapohifadhi na gharama ya usafirishaji kwenye hesabu zako. Acha wazi kwa 0.",
    deliveryType: "Uwasilishaji chaguomsingi",
    deliveryHome: "Uwasilishaji nyumbani",
    deliveryPoint: "Uwasilishaji kituoni",
    deliveryTypeHint:
      "Kwa uwasilishaji kituoni, kifurushi hubaki kwenye kituo cha Steadfast ili mteja akichukue.",
    webhookToken: "Tokeni ya webhook (Bearer)",
    generateToken: "Tengeneza tokeni",
    copyToken: "Nakili tokeni",
    tokenCopied: "Tokeni imenakiliwa",
    copyFailed: "Imeshindwa kunakili tokeni",
    webhookHint:
      "Kwenye paneli ya Steadfast, weka URL ya webhook iliyo hapa chini na tokeni hii kama tokeni yake ya Bearer. Masasisho yasiyo nayo hukataliwa. Tokeni mpya huchukua nafasi ya ile ya zamani mara unapohifadhi.",
    automationCarrier: "Msafirishaji",
    automationCarrierAuto: "Chagua kiotomatiki",
    automationCarrierHint:
      "Kiotomatiki hutumia msafirishaji wa kwanza anayehudumia njia ya kifurushi, msafirishaji wa ndani kwanza. Chagua mmoja ili umtumie kila wakati; kifurushi asichoweza kubeba utakituma kwa mkono.",
    automationSummaryCarrier: "Husafirisha kwa {carrier}.",
    courierCarrier: "Msafirishaji",
    bookConsignment: "Hifadhi mzigo",
    consignmentBooked: "Mzigo umehifadhiwa",
    voidConsignment: "Ghairi mzigo",
    voidConsignmentTitle: "Ughairi mzigo huu?",
    voidConsignmentConfirm:
      "Storify itaacha kuufuatilia, na gharama yake itaondolewa kwenye hesabu ikiwa msafirishaji bado hajauchukua. Msafirishaji hana API ya kughairi, kwa hivyo ughairi pia kwenye paneli yake.",
    voidConsignmentAction: "Ndiyo, ghairi mzigo",
    keepConsignment: "Baki na mzigo",
    vendorApiKey: "Ufunguo wa API",
    vendorSecretKey: "Ufunguo wa siri",
    vendorKeysHint:
      "Kutoka kwenye paneli yako ya Steadfast. Vifurushi unavyohifadhi hutozwa kwenye akaunti yako ya Steadfast, nayo hukulipa pesa taslimu inazokusanya.",
  },
  tr: {
    originNotSupported:
      "{carrier} yalnızca {country} çıkışlı gönderim yapar. Kullanmak için gönderim ülkenizi {country} olarak ayarlayın.",
    description:
      "Bangladeşli kurye: ülke genelinde kapıda ödemeli adrese ve noktaya teslimat.",
    panelNote:
      "Steadfast etiket basmaz ve API'si üzerinden iptal edilemez. Rezerve ettiğiniz her paketin etiketini Storify basar; burada iptal ettiğiniz bir gönderiyi Steadfast panelinde de iptal etmeniz gerekir.",
    apiKey: "API anahtarı",
    secretKey: "Gizli anahtar",
    charges: "Teslimat ücretleri",
    insideDhaka: "Dakka içi",
    outsideDhaka: "Dakka dışı",
    chargesHint:
      "Steadfast'in ücret API'si yoktur; bu yüzden rezervasyonda gördüğünüz fiyat ve defterlerinizdeki kargo maliyeti bunlardır. 0 için boş bırakın.",
    deliveryType: "Varsayılan teslimat",
    deliveryHome: "Adrese teslimat",
    deliveryPoint: "Noktaya teslimat",
    deliveryTypeHint:
      "Noktaya teslimatta paket, müşterinin teslim alacağı bir Steadfast noktasında bekler.",
    webhookToken: "Webhook belirteci (Bearer)",
    generateToken: "Belirteç oluştur",
    copyToken: "Belirteci kopyala",
    tokenCopied: "Belirteç kopyalandı",
    copyFailed: "Belirteç kopyalanamadı",
    webhookHint:
      "Steadfast panelinde aşağıdaki webhook URL'sini ve bu belirteci Bearer belirteci olarak girin. Belirteç taşımayan güncellemeler reddedilir. Yeni belirteç, kaydettiğiniz anda eskisinin yerini alır.",
    automationCarrier: "Kargo şirketi",
    automationCarrierAuto: "Otomatik seç",
    automationCarrierHint:
      "Otomatik seçim, paketin rotasına hizmet veren ilk kargo şirketini kullanır; yerel kurye önce gelir. Hep aynısını kullanmak için birini seçin; onun taşıyamadığı paketi elle gönderirsiniz.",
    automationSummaryCarrier: "{carrier} ile gönderir.",
    courierCarrier: "Kargo şirketi",
    bookConsignment: "Gönderiyi rezerve et",
    consignmentBooked: "Gönderi rezerve edildi",
    voidConsignment: "Gönderiyi iptal et",
    voidConsignmentTitle: "Bu gönderi iptal edilsin mi?",
    voidConsignmentConfirm:
      "Storify takibi bırakır ve kurye paketi henüz almadıysa maliyeti defterlerden düşülür. Kuryenin iptal API'si yoktur; bu yüzden gönderiyi kuryenin kendi panelinden de iptal edin.",
    voidConsignmentAction: "Evet, gönderiyi iptal et",
    keepConsignment: "Gönderiyi koru",
    vendorApiKey: "API anahtarı",
    vendorSecretKey: "Gizli anahtar",
    vendorKeysHint:
      "Steadfast panelinizden alın. Rezerve ettiğiniz paketler Steadfast hesabınıza faturalanır ve tahsil edilen nakit size ödenir.",
  },
  xh: {
    originNotSupported:
      "I-{carrier} ithumela kuphela isuka e-{country}. Seta ilizwe othumela usuka kulo libe ngu-{country} ukuze uyisebenzise.",
    description:
      "Inkampani yokuthumela yaseBangladesh: ukuhanjiswa ekhaya nakwindawo yokulanda, kunye nokuhlawula xa kufika kulo lonke ilizwe.",
    panelNote:
      "I-Steadfast ayiprinti iilebheli kwaye ayinakurhoxiswa nge-API yayo. I-Storify iprinta ilebheli yepasile nganye oyibhukileyo, kwaye into ethunyelwayo oyirhoxisa apha kufuneka uyirhoxise nakwiphaneli ye-Steadfast.",
    apiKey: "Isitshixo se-API",
    secretKey: "Isitshixo esiyimfihlo",
    charges: "Iindleko zokuhambisa",
    insideDhaka: "Ngaphakathi eDhaka",
    outsideDhaka: "Ngaphandle kweDhaka",
    chargesHint:
      "I-Steadfast ayinayo i-API yamaxabiso, ngoko la ngamaxabiso owabonayo xa ubhuka kunye neendleko zokuthumela kwiincwadi zakho. Shiya kungenanto ukuze kube ngu-0.",
    deliveryType: "Ukuhambisa okungagqibekanga",
    deliveryHome: "Ukuhanjiswa ekhaya",
    deliveryPoint: "Ukuhanjiswa kwindawo yokulanda",
    deliveryTypeHint:
      "Ekuhanjisweni kwindawo yokulanda, ipasile ihlala kwindawo ye-Steadfast apho umthengi ayilanda khona.",
    webhookToken: "Ithokheni ye-webhook (Bearer)",
    generateToken: "Yenza ithokheni",
    copyToken: "Kopa ithokheni",
    tokenCopied: "Ithokheni ikopiwe",
    copyFailed: "Ayikwazanga ukukopa ithokheni",
    webhookHint:
      "Kwiphaneli ye-Steadfast, faka i-URL ye-webhook engezantsi kunye nale thokheni njengethokheni yayo ye-Bearer. Uhlaziyo olungenayo luyaliwa. Ithokheni entsha ithatha indawo yendala xa ugcina.",
    automationCarrier: "Inkampani yokuthumela",
    automationCarrierAuto: "Khetha ngokuzenzekelayo",
    automationCarrierHint:
      "Okuzenzekelayo kusebenzisa inkampani yokuthumela yokuqala esebenza kwindlela yepasile, inkampani yasekhaya kuqala. Khetha enye ukuze uyisebenzise rhoqo; ipasile engenakuyithwala uya kuyithumela ngesandla.",
    automationSummaryCarrier: "Ithumela nge-{carrier}.",
    courierCarrier: "Inkampani yokuthumela",
    bookConsignment: "Bhuka into ethunyelwayo",
    consignmentBooked: "Into ethunyelwayo ibhukiwe",
    voidConsignment: "Rhoxisa into ethunyelwayo",
    voidConsignmentTitle: "Rhoxisa le nto ithunyelwayo?",
    voidConsignmentConfirm:
      "I-Storify iyayeka ukuyilandelela, kwaye iindleko zayo ziyasuswa kwiincwadi ukuba umthumeli akakayithathi. Umthumeli akanayo i-API yokurhoxisa, ngoko yirhoxise nakwiphaneli yakhe.",
    voidConsignmentAction: "Ewe, rhoxisa into ethunyelwayo",
    keepConsignment: "Gcina into ethunyelwayo",
    vendorApiKey: "Isitshixo se-API",
    vendorSecretKey: "Isitshixo esiyimfihlo",
    vendorKeysHint:
      "Kwiphaneli yakho ye-Steadfast. Iipasile ozibhukayo zibizwa kwi-akhawunti yakho ye-Steadfast, kwaye ikuhlawula imali eyiqokelelayo.",
  },
  yo: {
    originNotSupported:
      "{carrier} máa ń fi ẹrù ránṣẹ́ láti {country} nìkan. Ṣètò orílẹ̀-èdè ìfiránṣẹ́ rẹ sí {country} láti lò ó.",
    description:
      "Olùfiránṣẹ́ ilẹ̀ Bangladesh: ìfijíṣẹ́ sílé àti sí ibùdó, pẹ̀lú sísanwó nígbà ìfijíṣẹ́ jákèjádò orílẹ̀-èdè.",
    panelNote:
      "Steadfast kì í tẹ àmì ìfiránṣẹ́ jáde, a kò sì lè fagilé e nípasẹ̀ API rẹ̀. Storify ló ń tẹ àmì fún gbogbo ẹrù tí o bá forúkọ sílẹ̀, ẹrù tí o bá fagilé níbí gbọ́dọ̀ jẹ́ fífagilé nínú pánẹ́ẹ̀lì Steadfast pẹ̀lú.",
    apiKey: "Kọ́kọ́rọ́ API",
    secretKey: "Kọ́kọ́rọ́ àṣírí",
    charges: "Owó ìfijíṣẹ́",
    insideDhaka: "Nínú Dhaka",
    outsideDhaka: "Lẹ́yìn Dhaka",
    chargesHint:
      "Steadfast kò ní API iye owó, nítorí náà ìwọ̀nyí ni iye tí o máa rí nígbà ìforúkọsílẹ̀ àti owó ìfiránṣẹ́ nínú ìwé ìṣirò rẹ. Fi sílẹ̀ ní òfo fún 0.",
    deliveryType: "Ìfijíṣẹ́ àkọ́kọ́",
    deliveryHome: "Ìfijíṣẹ́ sílé",
    deliveryPoint: "Ìfijíṣẹ́ sí ibùdó",
    deliveryTypeHint:
      "Nínú ìfijíṣẹ́ sí ibùdó, ẹrù náà máa wà ní ibùdó Steadfast kí oníbàárà wá gbà á.",
    webhookToken: "Tókìnnì webhook (Bearer)",
    generateToken: "Ṣẹ̀dá tókìnnì",
    copyToken: "Ṣẹ̀dà tókìnnì",
    tokenCopied: "A ti ṣẹ̀dà tókìnnì",
    copyFailed: "Kò ṣeé ṣe láti ṣẹ̀dà tókìnnì náà",
    webhookHint:
      "Nínú pánẹ́ẹ̀lì Steadfast, tẹ URL webhook tó wà nísàlẹ̀ àti tókìnnì yìí gẹ́gẹ́ bí tókìnnì Bearer rẹ̀. A máa kọ àwọn ìmúdójúìwọ̀n tí kò ní in. Tókìnnì tuntun máa rọ́pò àtijọ́ ní kété tí o bá fipamọ́.",
    automationCarrier: "Olùgbé-ẹrù",
    automationCarrierAuto: "Yàn láìfọwọ́yí",
    automationCarrierHint:
      "Láìfọwọ́yí máa lo olùgbé-ẹrù àkọ́kọ́ tó ń sìn ọ̀nà ẹrù náà, olùfiránṣẹ́ inú ilé ló máa kọ́kọ́. Yan ọ̀kan láti máa lò ó nígbà gbogbo; ẹrù tí kò lè gbé, ìwọ ni yóò fi ọwọ́ rán an.",
    automationSummaryCarrier: "Ó ń fi {carrier} ránṣẹ́.",
    courierCarrier: "Olùgbé-ẹrù",
    bookConsignment: "Forúkọ ẹrù sílẹ̀",
    consignmentBooked: "A ti forúkọ ẹrù sílẹ̀",
    voidConsignment: "Fagilé ẹrù",
    voidConsignmentTitle: "Fagilé ẹrù yìí?",
    voidConsignmentConfirm:
      "Storify máa dáwọ́ títọpinpin rẹ̀ dúró, a ó sì yọ owó rẹ̀ kúrò nínú ìwé ìṣirò bí olùfiránṣẹ́ kò bá tíì gbé e. Olùfiránṣẹ́ kò ní API fún fífagilé, nítorí náà fagilé e nínú pánẹ́ẹ̀lì tirẹ̀ náà.",
    voidConsignmentAction: "Bẹ́ẹ̀ ni, fagilé ẹrù",
    keepConsignment: "Pa ẹrù mọ́",
    vendorApiKey: "Kọ́kọ́rọ́ API",
    vendorSecretKey: "Kọ́kọ́rọ́ àṣírí",
    vendorKeysHint:
      "Láti inú pánẹ́ẹ̀lì Steadfast rẹ. A máa gba owó ẹrù tí o forúkọ sílẹ̀ lórí àkáǹtì Steadfast rẹ, yóò sì san owó tí ó gbà fún ọ.",
  },
  zh: {
    originNotSupported:
      "{carrier} 仅从 {country} 发货。如需使用，请将发货国家设为 {country}。",
    description: "孟加拉国快递：全国上门派送和网点自提，支持货到付款。",
    panelNote:
      "Steadfast 不提供运单，也无法通过其 API 取消。Storify 会为你预订的每个包裹打印运单；在这里取消的托运单还需在 Steadfast 后台取消。",
    apiKey: "API 密钥",
    secretKey: "Secret 密钥",
    charges: "配送费",
    insideDhaka: "达卡市内",
    outsideDhaka: "达卡市外",
    chargesHint:
      "Steadfast 没有运费 API，因此预订时显示的价格和账目中的运费就是这里的金额。留空即为 0。",
    deliveryType: "默认配送方式",
    deliveryHome: "上门派送",
    deliveryPoint: "网点自提",
    deliveryTypeHint: "网点自提时，包裹留在 Steadfast 网点，由客户前往领取。",
    webhookToken: "Webhook 令牌 (Bearer)",
    generateToken: "生成令牌",
    copyToken: "复制令牌",
    tokenCopied: "令牌已复制",
    copyFailed: "无法复制令牌",
    webhookHint:
      "在 Steadfast 后台填写下方的 Webhook URL，并将此令牌作为其 Bearer 令牌。未携带令牌的更新会被拒绝。保存后，新令牌会替换旧令牌。",
    automationCarrier: "承运商",
    automationCarrierAuto: "自动选择",
    automationCarrierHint:
      "自动选择会使用第一个能服务该包裹线路的承运商，国内快递优先。选择一个即可始终使用它；它无法承运的包裹需要你手动发货。",
    automationSummaryCarrier: "通过 {carrier} 发货。",
    courierCarrier: "承运商",
    bookConsignment: "预订托运",
    consignmentBooked: "托运已预订",
    voidConsignment: "取消托运",
    voidConsignmentTitle: "取消此托运单？",
    voidConsignmentConfirm:
      "Storify 将停止跟踪它；如果快递员尚未揽收，其费用会从账目中冲回。该快递没有取消 API，因此请同时在快递自己的后台取消。",
    voidConsignmentAction: "是，取消托运",
    keepConsignment: "保留托运",
    vendorApiKey: "API 密钥",
    vendorSecretKey: "Secret 密钥",
    vendorKeysHint:
      "来自你的 Steadfast 后台。你预订的包裹费用由你的 Steadfast 账户承担，代收的现金也会支付给你。",
  },
  zu: {
    originNotSupported:
      "I-{carrier} ithumela kuphela isuka e-{country}. Setha izwe othumela usuka kulo libe yi-{country} ukuze uyisebenzise.",
    description:
      "Inkampani yokuthumela yaseBangladesh: ukulethwa ekhaya nasendaweni yokulanda, kanye nokukhokha lapho kulethwa ezweni lonke.",
    panelNote:
      "I-Steadfast ayiphrinti amalebula futhi ayikwazi ukukhanselwa nge-API yayo. I-Storify iphrinta ilebula yephasela ngalinye olibhukile, futhi okuthunyelwayo okukhansela lapha kufanele ukukhansele nasephaneli ye-Steadfast.",
    apiKey: "Ukhiye we-API",
    secretKey: "Ukhiye oyimfihlo",
    charges: "Izindleko zokulethwa",
    insideDhaka: "Ngaphakathi eDhaka",
    outsideDhaka: "Ngaphandle kweDhaka",
    chargesHint:
      "I-Steadfast ayinayo i-API yamanani, ngakho lawa amanani owabonayo uma ubhuka kanye nezindleko zokuthumela ezincwadini zakho. Shiya kungenalutho ukuze kube ngu-0.",
    deliveryType: "Ukulethwa okuzenzakalelayo",
    deliveryHome: "Ukulethwa ekhaya",
    deliveryPoint: "Ukulethwa endaweni yokulanda",
    deliveryTypeHint:
      "Ekulethweni endaweni yokulanda, iphasela lihlala endaweni ye-Steadfast lapho ikhasimende lilanda khona.",
    webhookToken: "Ithokheni ye-webhook (Bearer)",
    generateToken: "Dala ithokheni",
    copyToken: "Kopisha ithokheni",
    tokenCopied: "Ithokheni ikopishiwe",
    copyFailed: "Ayikwazanga ukukopisha ithokheni",
    webhookHint:
      "Ephanelini ye-Steadfast, faka i-URL ye-webhook engezansi kanye nale thokheni njengethokheni yayo ye-Bearer. Izibuyekezo ezingenayo ziyenqatshwa. Ithokheni entsha ithatha indawo yendala lapho ulondoloza.",
    automationCarrier: "Inkampani yokuthumela",
    automationCarrierAuto: "Khetha ngokuzenzakalelayo",
    automationCarrierHint:
      "Okuzenzakalelayo kusebenzisa inkampani yokuthumela yokuqala esebenzela umzila wephasela, inkampani yasekhaya kuqala. Khetha eyodwa ukuze uyisebenzise njalo; iphasela engakwazi ukulithwala uzolithumela ngesandla.",
    automationSummaryCarrier: "Ithumela nge-{carrier}.",
    courierCarrier: "Inkampani yokuthumela",
    bookConsignment: "Bhuka okuthunyelwayo",
    consignmentBooked: "Okuthunyelwayo kubhukiwe",
    voidConsignment: "Khansela okuthunyelwayo",
    voidConsignmentTitle: "Khansela lokhu okuthunyelwayo?",
    voidConsignmentConfirm:
      "I-Storify iyayeka ukukulandelela, futhi izindleko zakho zisuswa ezincwadini uma umthumeli engakakuthathi. Umthumeli akanayo i-API yokukhansela, ngakho kukhansele nasephaneli yakhe.",
    voidConsignmentAction: "Yebo, khansela okuthunyelwayo",
    keepConsignment: "Gcina okuthunyelwayo",
    vendorApiKey: "Ukhiye we-API",
    vendorSecretKey: "Ukhiye oyimfihlo",
    vendorKeysHint:
      "Kusuka ephanelini yakho ye-Steadfast. Amaphasela owabhukayo akhokhiswa ku-akhawunti yakho ye-Steadfast, futhi ikukhokhela imali eyiqoqayo.",
  },
};

const english = Object.keys(T.en);
if (english.length !== Object.keys(PATHS).length || english.some((key) => !PATHS[key])) {
  throw new Error("English keys and PATHS differ");
}

// Every locale is checked before any file is written, so a mistake in the
// last language cannot leave the first seventeen half-updated.
const updates = [];
for (const locale of Object.keys(T)) {
  const keys = Object.keys(T[locale]);
  if (keys.length !== english.length || keys.some((key, index) => key !== english[index])) {
    throw new Error(`${locale}: keys differ from English`);
  }
  for (const key of english) {
    if (messageContract(T.en[key]) !== messageContract(T[locale][key])) {
      throw new Error(`${locale} ${key} changes the message's arguments: ${T[locale][key]}`);
    }
  }
  const path = `locales/${locale}.json`;
  // Read whole into memory first; the file is only ever written from it.
  const document = JSON.parse(await readFile(path, "utf8"));
  updates.push({ locale, path, document });
}

if (updates.length !== 18) {
  throw new Error(`Expected 18 locales, got ${updates.length}`);
}

for (const { locale, path, document } of updates) {
  for (const key of english) setMessage(document, PATHS[key], T[locale][key]);
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
