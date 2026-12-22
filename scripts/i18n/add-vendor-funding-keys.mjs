import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: sellers funding loyalty points, in all 18 locales — the store's two
 * switches (`admin.settings.orders.*`), the seller's own card
 * (`vendor.loyaltyFunding.*`) and the payout line
 * (`vendor.payoutDetail.adjustment.*`) — and the finance payout labels, which
 * exist in English and Bengali only like the rest of the finance screens.
 *
 * Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n" shape as the
 * other add-*-keys scripts, so each file's diff is just the new keys. Every
 * translation must carry the English message's arguments exactly (checked).
 * Run once: `node scripts/i18n/add-vendor-funding-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

const ADMIN = "admin.settings.orders.";
const VENDOR = "vendor.loyaltyFunding.";
const PAYOUT = "vendor.payoutDetail.adjustment.";

// Per locale, in this order: the store's switch, its hint, the share's label,
// its hint, its unit; the seller's card title, description, switch, hint,
// "not allowed", "save failed"; the payout line and its hint.
const T = {
  en: [
    "Let sellers fund points",
    "Sellers can choose, in their own settings, to pay for the points spent on their products. A seller who does is charged their share out of their payout, and commission stays on the full price. Everyone else is paid in full, with the store paying for the points.",
    "Share of the points a seller pays",
    "Of what points paid of that seller's goods. It is frozen onto each order, so changing it moves no order already placed.",
    "% of what points paid",
    "Customer loyalty points",
    "Shoppers can pay for part of an order with the points they have earned. By default the store pays for them and you are paid in full.",
    "Fund the points spent on my products",
    "When a shopper pays for your goods with points, {percent}% of what the points paid comes out of your payout. Your commission stays on the full price. It applies to orders placed after you switch it on; if a refund gives the points back, so does your share.",
    "The store is not letting sellers fund points right now, so this has no effect until it does.",
    "Could not save that. Try again.",
    "Loyalty points you funded",
    "your share of the points shoppers spent on your goods",
  ],
  af: [
    "Laat verkopers punte finansier",
    "Verkopers kan in hul eie instellings kies om vir die punte te betaal wat op hul produkte spandeer word. 'n Verkoper wat dit doen, word sy deel van sy uitbetaling gehef, en kommissie bly op die volle prys. Almal anders word ten volle betaal, met die winkel wat vir die punte betaal.",
    "Deel van die punte wat 'n verkoper betaal",
    "Van wat punte van daardie verkoper se goedere betaal het. Dit word op elke bestelling vasgevries, so 'n verandering raak nie bestellings wat reeds geplaas is nie.",
    "% van wat punte betaal het",
    "Kliënte se lojaliteitspunte",
    "Kopers kan vir 'n deel van 'n bestelling met punte betaal wat hulle verdien het. Gewoonlik betaal die winkel daarvoor en jy word ten volle betaal.",
    "Finansier die punte wat op my produkte spandeer word",
    "As 'n koper met punte vir jou goedere betaal, kom {percent}% van wat die punte betaal het van jou uitbetaling af. Jou kommissie bly op die volle prys. Dit geld vir bestellings wat geplaas word nadat jy dit aangeskakel het; as 'n terugbetaling die punte teruggee, kry jy ook jou deel terug.",
    "Die winkel laat verkopers nie nou punte finansier nie, so dit het geen effek totdat dit weer toegelaat word nie.",
    "Kon dit nie stoor nie. Probeer weer.",
    "Lojaliteitspunte wat jy gefinansier het",
    "jou deel van die punte wat kopers op jou goedere spandeer het",
  ],
  ar: [
    "السماح للبائعين بتمويل النقاط",
    "يمكن للبائعين أن يختاروا، من إعداداتهم الخاصة، دفع تكلفة النقاط التي تُنفق على منتجاتهم. يُخصم من دفعة البائع الذي يفعل ذلك حصته، وتبقى العمولة على السعر الكامل. أما الباقون فيُدفع لهم كاملًا والمتجر يتحمل تكلفة النقاط.",
    "حصة البائع من النقاط",
    "من الجزء الذي دفعته النقاط من بضاعة ذلك البائع. تُثبَّت على كل طلب، لذا لا يؤثر تغييرها على الطلبات المقدمة سابقًا.",
    "% مما دفعته النقاط",
    "نقاط ولاء العملاء",
    "يمكن للمتسوقين دفع جزء من الطلب بالنقاط التي كسبوها. افتراضيًا يتحمل المتجر تكلفتها ويُدفع لك المبلغ كاملًا.",
    "تمويل النقاط التي تُنفق على منتجاتي",
    "عندما يدفع متسوق ثمن بضاعتك بالنقاط، يُخصم {percent}% مما دفعته النقاط من دفعتك. تبقى عمولتك على السعر الكامل. ينطبق ذلك على الطلبات المقدمة بعد تفعيله؛ وإذا أعاد استرداد النقاط فستُعاد إليك حصتك أيضًا.",
    "لا يسمح المتجر للبائعين بتمويل النقاط حاليًا، لذا لن يكون لهذا أي تأثير إلى أن يسمح بذلك.",
    "تعذّر الحفظ. حاول مرة أخرى.",
    "نقاط الولاء التي موّلتها",
    "حصتك من النقاط التي أنفقها المتسوقون على بضاعتك",
  ],
  bn: [
    "বিক্রেতাদের পয়েন্টের খরচ বহন করতে দিন",
    "বিক্রেতারা নিজেদের সেটিংসে বেছে নিতে পারেন যে তাদের পণ্যে খরচ হওয়া পয়েন্টের খরচ তারা বহন করবেন। যিনি তা করেন, তার পেআউট থেকে তার অংশ কাটা হয়, আর কমিশন পুরো দামেই থাকে। বাকি সবাই পুরো টাকা পান, পয়েন্টের খরচ স্টোর বহন করে।",
    "বিক্রেতা পয়েন্টের যত অংশ বহন করবেন",
    "ওই বিক্রেতার পণ্যের দামের যে অংশ পয়েন্ট দিয়ে মেটানো হয়েছে তার। এটি প্রতিটি অর্ডারে জমা হয়ে যায়, তাই বদলালে আগে দেওয়া অর্ডার প্রভাবিত হয় না।",
    "% পয়েন্ট দিয়ে মেটানো অংশের",
    "গ্রাহকদের লয়্যালটি পয়েন্ট",
    "ক্রেতারা অর্জিত পয়েন্ট দিয়ে অর্ডারের একটি অংশ মেটাতে পারেন। সাধারণত স্টোর তার খরচ দেয় আর আপনি পুরো টাকা পান।",
    "আমার পণ্যে খরচ হওয়া পয়েন্টের খরচ বহন করুন",
    "কোনো ক্রেতা পয়েন্ট দিয়ে আপনার পণ্যের দাম মেটালে, পয়েন্ট যা মিটিয়েছে তার {percent}% আপনার পেআউট থেকে কাটা হয়। আপনার কমিশন পুরো দামেই থাকে। এটি চালু করার পরে দেওয়া অর্ডারে প্রযোজ্য; রিফান্ডে পয়েন্ট ফেরত গেলে আপনার অংশও ফেরত আসে।",
    "স্টোর এখন বিক্রেতাদের পয়েন্টের খরচ বহন করতে দিচ্ছে না, তাই অনুমতি না দেওয়া পর্যন্ত এর কোনো প্রভাব নেই।",
    "সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।",
    "আপনার বহন করা লয়্যালটি পয়েন্ট",
    "ক্রেতারা আপনার পণ্যে যে পয়েন্ট খরচ করেছেন তার আপনার অংশ",
  ],
  de: [
    "Verkäufern erlauben, Punkte zu finanzieren",
    "Verkäufer können in ihren eigenen Einstellungen wählen, die auf ihre Produkte eingelösten Punkte selbst zu bezahlen. Wer das tut, dem wird sein Anteil von der Auszahlung abgezogen, und die Provision bleibt auf dem vollen Preis. Alle anderen werden voll bezahlt; der Shop trägt die Punkte.",
    "Anteil der Punkte, den ein Verkäufer trägt",
    "Von dem, was Punkte an der Ware dieses Verkäufers bezahlt haben. Er wird auf jede Bestellung festgeschrieben, eine Änderung betrifft daher keine bereits aufgegebene Bestellung.",
    "% dessen, was Punkte bezahlt haben",
    "Treuepunkte der Kunden",
    "Kunden können einen Teil einer Bestellung mit gesammelten Punkten bezahlen. Standardmäßig trägt der Shop die Kosten, und Sie werden voll bezahlt.",
    "Auf meine Produkte eingelöste Punkte finanzieren",
    "Zahlt ein Kunde Ihre Ware mit Punkten, werden {percent}% dessen, was die Punkte bezahlt haben, von Ihrer Auszahlung abgezogen. Ihre Provision bleibt auf dem vollen Preis. Es gilt für Bestellungen, die nach dem Einschalten aufgegeben werden; geben Rückerstattungen die Punkte zurück, erhalten Sie auch Ihren Anteil zurück.",
    "Der Shop lässt Verkäufer derzeit keine Punkte finanzieren, daher hat das keine Wirkung, bis er es wieder erlaubt.",
    "Das ließ sich nicht speichern. Versuchen Sie es erneut.",
    "Von Ihnen finanzierte Treuepunkte",
    "Ihr Anteil an den Punkten, die Kunden auf Ihre Ware eingelöst haben",
  ],
  es: [
    "Permitir que los vendedores financien puntos",
    "Los vendedores pueden elegir, en sus propios ajustes, pagar los puntos que se gastan en sus productos. A quien lo hace se le descuenta su parte del pago, y la comisión se mantiene sobre el precio completo. Todos los demás cobran íntegro y la tienda paga los puntos.",
    "Parte de los puntos que paga un vendedor",
    "De lo que los puntos pagaron de los artículos de ese vendedor. Se fija en cada pedido, así que cambiarlo no afecta a pedidos ya hechos.",
    "% de lo que pagaron los puntos",
    "Puntos de fidelidad de los clientes",
    "Los compradores pueden pagar parte de un pedido con los puntos que han ganado. Por defecto los paga la tienda y tú cobras íntegro.",
    "Financiar los puntos gastados en mis productos",
    "Cuando un comprador paga tus artículos con puntos, el {percent}% de lo que pagaron los puntos se descuenta de tu pago. Tu comisión se mantiene sobre el precio completo. Se aplica a los pedidos hechos después de activarlo; si un reembolso devuelve los puntos, también se te devuelve tu parte.",
    "La tienda no permite ahora que los vendedores financien puntos, así que esto no tiene efecto hasta que lo permita.",
    "No se pudo guardar. Inténtalo de nuevo.",
    "Puntos de fidelidad que financiaste",
    "tu parte de los puntos que los compradores gastaron en tus artículos",
  ],
  fr: [
    "Autoriser les vendeurs à financer des points",
    "Les vendeurs peuvent choisir, dans leurs propres paramètres, de payer les points dépensés sur leurs produits. Celui qui le fait voit sa part déduite de son versement, et la commission reste calculée sur le prix complet. Tous les autres sont payés en totalité, la boutique prenant les points à sa charge.",
    "Part des points payée par un vendeur",
    "De ce que les points ont payé des articles de ce vendeur. Elle est figée sur chaque commande : la modifier n'affecte aucune commande déjà passée.",
    "% de ce que les points ont payé",
    "Points de fidélité des clients",
    "Les acheteurs peuvent régler une partie d'une commande avec les points gagnés. Par défaut, la boutique les finance et vous êtes payé en totalité.",
    "Financer les points dépensés sur mes produits",
    "Quand un acheteur règle vos articles avec des points, {percent} % de ce que les points ont payé est déduit de votre versement. Votre commission reste calculée sur le prix complet. Cela s'applique aux commandes passées après l'activation ; si un remboursement rend les points, votre part vous est aussi rendue.",
    "La boutique ne laisse pas les vendeurs financer des points pour le moment : cela n'a donc aucun effet tant qu'elle ne l'autorise pas.",
    "Enregistrement impossible. Réessayez.",
    "Points de fidélité que vous avez financés",
    "votre part des points que les acheteurs ont dépensés sur vos articles",
  ],
  ha: [
    "Bari masu sayarwa su ɗauki nauyin maki",
    "Masu sayarwa za su iya zaɓa, a saitunansu, su biya maki da aka kashe a kan kayansu. Wanda ya yi haka, ana cire rabonsa daga biyan kuɗinsa, kwamiti kuma ya tsaya a kan cikakken farashi. Sauran ana biyansu cikakke, shago ne ke biyan maki.",
    "Kason maki da mai sayarwa ke biya",
    "Daga abin da maki suka biya na kayan wannan mai sayarwa. Ana daskare shi a kan kowane oda, don haka canza shi ba ya shafar odar da aka riga aka yi.",
    "% na abin da maki suka biya",
    "Makin amincin abokan ciniki",
    "Masu saye za su iya biyan wani ɓangare na oda da maki da suka samu. Ta asali shago ne ke biya, kai kuma ana biyanka cikakke.",
    "Ɗauki nauyin maki da aka kashe a kan kayana",
    "Idan mai saye ya biya kayanka da maki, {percent}% na abin da maki suka biya ana cire shi daga biyan kuɗinka. Kwamitinka yana tsayawa a kan cikakken farashi. Yana aiki ga odar da aka yi bayan ka kunna shi; idan mayar da kuɗi ya dawo da maki, rabonka ma yana dawowa.",
    "Shago bai bar masu sayarwa su ɗauki nauyin maki yanzu ba, don haka wannan ba shi da tasiri har sai ya bari.",
    "Ba a iya adanawa ba. Sake gwadawa.",
    "Makin amincin da ka ɗauki nauyi",
    "rabonka na makin da masu saye suka kashe a kan kayanka",
  ],
  hi: [
    "विक्रेताओं को पॉइंट का खर्च उठाने दें",
    "विक्रेता अपनी सेटिंग्स में चुन सकते हैं कि उनके उत्पादों पर खर्च हुए पॉइंट का भुगतान वे करेंगे। जो ऐसा करता है, उसके पेआउट से उसका हिस्सा काटा जाता है, और कमीशन पूरी कीमत पर ही रहता है। बाकी सभी को पूरा भुगतान मिलता है, पॉइंट का खर्च स्टोर उठाता है।",
    "पॉइंट का वह हिस्सा जो विक्रेता चुकाता है",
    "उस विक्रेता के सामान पर पॉइंट ने जितना चुकाया, उसका। यह हर ऑर्डर पर तय हो जाता है, इसलिए इसे बदलने से पहले दिए गए ऑर्डर पर असर नहीं पड़ता।",
    "% पॉइंट द्वारा चुकाई राशि का",
    "ग्राहकों के लॉयल्टी पॉइंट",
    "खरीदार कमाए हुए पॉइंट से ऑर्डर का कुछ हिस्सा चुका सकते हैं। आमतौर पर इनका खर्च स्टोर उठाता है और आपको पूरा भुगतान मिलता है।",
    "मेरे उत्पादों पर खर्च हुए पॉइंट का खर्च उठाएँ",
    "जब कोई खरीदार आपके सामान का भुगतान पॉइंट से करता है, तो पॉइंट ने जितना चुकाया उसका {percent}% आपके पेआउट से कटता है। आपका कमीशन पूरी कीमत पर ही रहता है। यह चालू करने के बाद दिए गए ऑर्डर पर लागू होता है; रिफंड में पॉइंट लौटने पर आपका हिस्सा भी लौटता है।",
    "स्टोर अभी विक्रेताओं को पॉइंट का खर्च उठाने नहीं दे रहा, इसलिए जब तक वह अनुमति न दे, इसका कोई असर नहीं होगा।",
    "सहेजा नहीं जा सका। फिर कोशिश करें।",
    "आपके द्वारा उठाए गए लॉयल्टी पॉइंट",
    "खरीदारों ने आपके सामान पर जो पॉइंट खर्च किए, उनमें आपका हिस्सा",
  ],
  ig: [
    "Kwe ka ndị na-ere ahịa kwụọ ụgwọ akara",
    "Ndị na-ere ahịa nwere ike ịhọrọ, na nhazi nke ha, ịkwụ ụgwọ akara a na-eji n'ihe ha na-ere. Onye na-eme ya, a na-ewepụ òkè ya na ịkwụ ụgwọ ya, kọmịshọn na-anọkwa na ọnụahịa zuru ezu. Ndị ọzọ niile na-enweta ụgwọ zuru ezu, ụlọ ahịa na-akwụ ụgwọ akara.",
    "Òkè akara onye na-ere ahịa na-akwụ",
    "Site n'ihe akara kwụrụ n'ihe onye na-ere ahịa ahụ. A na-akpọchi ya n'oda ọ bụla, ya mere ịgbanwe ya adịghị emetụta oda e mebeburu.",
    "% nke ihe akara kwụrụ",
    "Akara ntụkwasị obi ndị ahịa",
    "Ndị na-azụ ahịa nwere ike iji akara ha nwetara kwụọ otu akụkụ nke oda. Ọ bụ ụlọ ahịa na-akwụ ya na-enweghị mgbanwe, e kwụọkwa gị ụgwọ zuru ezu.",
    "Kwụọ ụgwọ akara a na-eji n'ngwaahịa m",
    "Mgbe onye na-azụ ahịa jiri akara kwụọ ụgwọ ngwaahịa gị, {percent}% nke ihe akara kwụrụ na-esi n'ịkwụ ụgwọ gị pụọ. Kọmịshọn gị na-anọ na ọnụahịa zuru ezu. Ọ na-emetụta oda e mere mgbe ị mepere ya; ma ọ bụrụ na ịgbazinye ego na-eweghachi akara, òkè gị na-alọghachi.",
    "Ụlọ ahịa anaghị ekwe ka ndị na-ere ahịa kwụọ ụgwọ akara ugbu a, ya mere nke a enweghị mmetụta ruo mgbe o kwere.",
    "Enweghị ike ichekwa ya. Nwaa ọzọ.",
    "Akara ntụkwasị obi ị kwụrụ ụgwọ",
    "òkè gị n'akara ndị na-azụ ahịa mefuru n'ngwaahịa gị",
  ],
  ja: [
    "出品者によるポイントの負担を許可する",
    "出品者は自分の設定で、自分の商品に使われたポイントを負担することを選べます。負担する出品者は、その分が支払いから差し引かれ、手数料は商品の全額にかかったままです。それ以外の出品者は全額が支払われ、ポイントはストアが負担します。",
    "出品者が負担するポイントの割合",
    "その出品者の商品代金のうちポイントで支払われた分に対する割合です。各注文に固定されるため、変更しても注文済みのものには影響しません。",
    "% (ポイントで支払われた分)",
    "お客様のロイヤルティポイント",
    "購入者は貯めたポイントで注文の一部を支払えます。通常はストアが負担し、あなたには全額が支払われます。",
    "自分の商品に使われたポイントを負担する",
    "購入者があなたの商品の代金をポイントで支払うと、ポイントで支払われた額の {percent}% があなたの支払いから差し引かれます。手数料は全額にかかったままです。オンにした後の注文に適用され、返金でポイントが戻る場合はあなたの分も戻ります。",
    "現在ストアは出品者によるポイントの負担を認めていないため、認められるまでは何も変わりません。",
    "保存できませんでした。もう一度お試しください。",
    "あなたが負担したロイヤルティポイント",
    "購入者があなたの商品に使ったポイントのうち、あなたの負担分",
  ],
  nl: [
    "Verkopers punten laten financieren",
    "Verkopers kunnen in hun eigen instellingen kiezen om de punten te betalen die aan hun producten worden besteed. Wie dat doet, krijgt zijn aandeel van de uitbetaling afgetrokken, en de commissie blijft over de volle prijs. Alle anderen worden volledig betaald, waarbij de winkel de punten betaalt.",
    "Aandeel van de punten dat een verkoper betaalt",
    "Van wat punten van de goederen van die verkoper hebben betaald. Het wordt op elke bestelling vastgelegd, dus een wijziging raakt geen bestelling die al is geplaatst.",
    "% van wat punten betaalden",
    "Loyaliteitspunten van klanten",
    "Kopers kunnen een deel van een bestelling betalen met punten die ze hebben verdiend. Standaard betaalt de winkel ze en word jij volledig uitbetaald.",
    "De punten financieren die aan mijn producten worden besteed",
    "Als een koper jouw goederen met punten betaalt, gaat {percent}% van wat de punten betaalden af van je uitbetaling. Je commissie blijft over de volle prijs. Het geldt voor bestellingen die zijn geplaatst nadat je het inschakelt; geeft een terugbetaling de punten terug, dan krijg je ook je aandeel terug.",
    "De winkel laat verkopers nu geen punten financieren, dus dit heeft geen effect totdat dat weer mag.",
    "Opslaan is niet gelukt. Probeer het opnieuw.",
    "Loyaliteitspunten die je hebt gefinancierd",
    "jouw aandeel in de punten die kopers aan je goederen hebben besteed",
  ],
  sw: [
    "Ruhusu wauzaji kugharamia pointi",
    "Wauzaji wanaweza kuchagua, kwenye mipangilio yao, kulipia pointi zinazotumika kwenye bidhaa zao. Anayefanya hivyo hukatwa sehemu yake kwenye malipo yake, na kamisheni inabaki kwenye bei kamili. Wengine wote hulipwa kikamilifu, duka likilipia pointi.",
    "Sehemu ya pointi anayolipa muuzaji",
    "Ya kile pointi zilicholipia kwenye bidhaa za muuzaji huyo. Hugandishwa kwenye kila oda, kwa hivyo kuibadilisha hakuathiri oda zilizokwisha wekwa.",
    "% ya kile pointi zilicholipia",
    "Pointi za uaminifu za wateja",
    "Wanunuzi wanaweza kulipia sehemu ya oda kwa pointi walizopata. Kwa kawaida duka huzilipia na wewe unalipwa kikamilifu.",
    "Gharamia pointi zinazotumika kwenye bidhaa zangu",
    "Mnunuzi anapolipia bidhaa zako kwa pointi, {percent}% ya kile pointi zilicholipia hukatwa kwenye malipo yako. Kamisheni yako inabaki kwenye bei kamili. Inatumika kwa oda zilizowekwa baada ya kuiwasha; marejesho yakirudisha pointi, sehemu yako pia inarudi.",
    "Duka halisi kuruhusu wauzaji kugharamia pointi kwa sasa, kwa hivyo hii haina athari hadi litakaporuhusu.",
    "Imeshindwa kuhifadhi. Jaribu tena.",
    "Pointi za uaminifu ulizogharamia",
    "sehemu yako ya pointi ambazo wanunuzi walitumia kwenye bidhaa zako",
  ],
  tr: [
    "Satıcıların puanları finanse etmesine izin ver",
    "Satıcılar kendi ayarlarında, ürünlerinde harcanan puanların bedelini ödemeyi seçebilir. Bunu yapan satıcının payı ödemesinden düşülür, komisyon ise tam fiyat üzerinden kalır. Diğer herkese tam ödeme yapılır, puanları mağaza öder.",
    "Satıcının ödediği puan payı",
    "O satıcının ürünleri için puanların ödediği tutarın. Her siparişe sabitlenir, bu yüzden değiştirmek verilmiş siparişleri etkilemez.",
    "% puanların ödediği tutarın",
    "Müşteri sadakat puanları",
    "Alıcılar kazandıkları puanlarla siparişin bir kısmını ödeyebilir. Varsayılan olarak bedelini mağaza öder ve size tam ödeme yapılır.",
    "Ürünlerimde harcanan puanları finanse et",
    "Bir alıcı ürünlerinizin bedelini puanla ödediğinde, puanların ödediği tutarın %{percent} kadarı ödemenizden düşülür. Komisyonunuz tam fiyat üzerinden kalır. Açtıktan sonra verilen siparişler için geçerlidir; iade puanları geri verirse payınız da size geri verilir.",
    "Mağaza şu anda satıcıların puanları finanse etmesine izin vermiyor, bu yüzden izin verene kadar bunun bir etkisi olmaz.",
    "Kaydedilemedi. Tekrar deneyin.",
    "Finanse ettiğiniz sadakat puanları",
    "alıcıların ürünlerinize harcadığı puanlardaki payınız",
  ],
  xh: [
    "Vumela abathengisi baxhase amanqaku",
    "Abathengisi banokukhetha, kwizicwangciso zabo, ukuhlawula amanqaku asetyenziswa kwiimveliso zabo. Lowo wenjenjalo ususwa isabelo sakhe kwintlawulo yakhe, ikhomishini ihlala kwixabiso eligcweleyo. Bonke abanye bahlawulwa ngokupheleleyo, ivenkile ihlawula amanqaku.",
    "Isabelo samanqaku esihlawulwa ngumthengisi",
    "Kokuhlawulwe ngamanqaku kwimpahla yalo mthengisi. Siqhwalelwa kuodolo nganye, ngoko ukusitshintsha akuchaphazeli odolo esele zenziwe.",
    "% yokuhlawulwe ngamanqaku",
    "Amanqaku othando abathengi",
    "Abathengi banokuhlawula inxalenye ye-odolo ngamanqaku abawafumeneyo. Ngokuqhelekileyo ivenkile iyawahlawula wena uhlawulwa ngokupheleleyo.",
    "Xhasa amanqaku asetyenziswa kwiimveliso zam",
    "Xa umthengi ehlawula impahla yakho ngamanqaku, {percent}% yokuhlawulwe ngamanqaku isuswa kwintlawulo yakho. Ikhomishini yakho ihlala kwixabiso eligcweleyo. Isebenza kwii-odolo ezenziwe emva kokuyivula; xa imbuyekezo ibuyisa amanqaku, isabelo sakho siyabuya.",
    "Ivenkile ayibavumeli abathengisi baxhase amanqaku okwangoku, ngoko oku akunamphumo de ivumele.",
    "Ayikwazanga ukugcinwa. Zama kwakhona.",
    "Amanqaku othando owaxhasileyo",
    "isabelo sakho samanqaku abawasebenzisileyo abathengi kwimpahla yakho",
  ],
  yo: [
    "Jẹ́ kí àwọn olùtà ṣètìlẹ́yìn fún pọ́ìǹtì",
    "Àwọn olùtà lè yàn, nínú ètò tiwọn, láti san pọ́ìǹtì tí a ná lórí àwọn ọjà wọn. Ẹni tó bá ṣe bẹ́ẹ̀, a yọ ìpín rẹ̀ kúrò nínú ìsanwó rẹ̀, kọmíṣọ̀n sì wà lórí iye kíkún. A san gbogbo àwọn yòókù ní kíkún, ṣọ́ọ̀bù ló ń san pọ́ìǹtì.",
    "Ìpín pọ́ìǹtì tí olùtà ń san",
    "Nínú ohun tí pọ́ìǹtì san lórí ọjà olùtà náà. A dì í mọ́ ọdà kọ̀ọ̀kan, nítorí náà yíyí i padà kò kan ọdà tí a ti ṣe.",
    "% ohun tí pọ́ìǹtì san",
    "Pọ́ìǹtì ìdúróṣinṣin àwọn oníbàárà",
    "Àwọn olùrà lè fi pọ́ìǹtì tí wọ́n jẹ́ san apá kan ọdà. Ṣọ́ọ̀bù ló ń san án ní àìyípadà, a sì san ọ́ ní kíkún.",
    "Ṣètìlẹ́yìn fún pọ́ìǹtì tí a ná lórí àwọn ọjà mi",
    "Nígbà tí olùrà bá fi pọ́ìǹtì san fún ọjà rẹ, {percent}% ohun tí pọ́ìǹtì san ni a yọ kúrò nínú ìsanwó rẹ. Kọmíṣọ̀n rẹ wà lórí iye kíkún. Ó kan àwọn ọdà tí a ṣe lẹ́yìn tí o bá tan án; bí ìdápadà owó bá dá pọ́ìǹtì padà, ìpín rẹ náà á padà.",
    "Ṣọ́ọ̀bù kò jẹ́ kí àwọn olùtà ṣètìlẹ́yìn fún pọ́ìǹtì lọ́wọ́lọ́wọ́, nítorí náà èyí kò ní ipa títí tí yóò fi gbà.",
    "A kò lè fi pamọ́. Gbìyànjú lẹ́ẹ̀kan sí i.",
    "Pọ́ìǹtì ìdúróṣinṣin tí o ṣètìlẹ́yìn fún",
    "ìpín rẹ nínú pọ́ìǹtì tí àwọn olùrà ná lórí àwọn ọjà rẹ",
  ],
  zh: [
    "允许卖家承担积分费用",
    "卖家可以在自己的设置中选择承担其商品上使用的积分费用。这样做的卖家,其份额会从付款中扣除,佣金仍按全价计算。其他所有卖家照常全额收款,积分由商店承担。",
    "卖家承担的积分比例",
    "占该卖家商品中由积分支付部分的比例。该比例会固定在每个订单上,因此更改不会影响已下的订单。",
    "% 的积分支付部分",
    "顾客忠诚积分",
    "买家可以用已获得的积分支付订单的一部分。默认由商店承担,您照常全额收款。",
    "承担用于我的商品的积分费用",
    "当买家用积分支付您的商品时,积分所支付金额的 {percent}% 会从您的付款中扣除。您的佣金仍按全价计算。仅适用于开启之后下的订单;若退款退回了积分,您的份额也会一并退回。",
    "商店目前不允许卖家承担积分费用,因此在允许之前这不会产生任何效果。",
    "无法保存。请重试。",
    "您承担的忠诚积分",
    "买家花在您商品上的积分中由您承担的部分",
  ],
  zu: [
    "Vumela abathengisi bakhokhele amaphuzu",
    "Abathengisi bangakhetha, ezilungiselelweni zabo, ukukhokhela amaphuzu asetshenziswe ezintweni zabo. Lowo owenza kanjalo, isabelo sakhe sikhishwa enkokhelweni yakhe, ikhomishini ihlala emalini egcwele. Wonke amanye akhokhelwa ngokugcwele, isitolo sikhokhela amaphuzu.",
    "Isabelo samaphuzu esikhokhwa umthengisi",
    "Kulokho amaphuzu akukhokhele kimpahla yalowo mthengisi. Siqinisiwe ku-oda ngalinye, ngakho ukusishintsha akuthinti ama-oda asenziwe.",
    "% yalokho amaphuzu akukhokhile",
    "Amaphuzu othando amakhasimende",
    "Abathengi bangakhokha ingxenye ye-oda ngamaphuzu abawathole. Ngokujwayelekile isitolo siyawakhokhela futhi wena ukhokhelwa ngokugcwele.",
    "Khokhela amaphuzu asetshenziswe ezintweni zami",
    "Lapho umthengi ekhokha impahla yakho ngamaphuzu, u-{percent}% walokho amaphuzu akukhokhile ukhishwa enkokhelweni yakho. Ikhomishini yakho ihlala emalini egcwele. Isebenza kuma-oda enziwe ngemuva kokuyivula; uma ukubuyiselwa kwemali kubuyisa amaphuzu, isabelo sakho siyabuya.",
    "Isitolo asibavumeli abathengisi bakhokhele amaphuzu okwamanje, ngakho lokhu akunamphumela kuze kube yilapho sivuma.",
    "Ayikwazanga ukulondolozwa. Zama futhi.",
    "Amaphuzu othando owakhokhelele",
    "isabelo sakho samaphuzu abathengi abawasebenzise empahleni yakho",
  ],
};

const SUFFIXES = [
  [ADMIN, "loyaltyVendorFundingEnabled"],
  [ADMIN, "loyaltyVendorFundingEnabledHint"],
  [ADMIN, "loyaltyVendorSharePercent"],
  [ADMIN, "loyaltyVendorSharePercentHint"],
  [ADMIN, "loyaltyVendorSharePercentUnit"],
  [VENDOR, "title"],
  [VENDOR, "description"],
  [VENDOR, "switch"],
  [VENDOR, "switchHint"],
  [VENDOR, "notAllowed"],
  [VENDOR, "saveFailed"],
  [PAYOUT, "loyaltyFunding"],
  [PAYOUT, "loyaltyFundingHint"],
];

// The finance screens are translated into English and Bengali only.
const FINANCE = {
  en: {
    "finance.reliability.loyaltyFunding": "Loyalty points funded",
    "finance.payout.adjustment.loyaltyFunding": "Loyalty points funded",
    "finance.payout.adjustment.loyaltyFundingHint": "the vendor's share of the points shoppers spent on their goods",
  },
  bn: {
    "finance.reliability.loyaltyFunding": "অর্থায়ন করা লয়্যালটি পয়েন্ট",
    "finance.payout.adjustment.loyaltyFunding": "লয়্যালটি পয়েন্টের অর্থায়ন",
    "finance.payout.adjustment.loyaltyFundingHint": "ক্রেতারা বিক্রেতার পণ্যে যে পয়েন্ট খরচ করেছেন তার বিক্রেতার অংশ",
  },
};

for (const locale of LOCALES) {
  const values = T[locale];
  if (!values || values.length !== SUFFIXES.length) throw new Error(`${locale}: expected ${SUFFIXES.length} strings`);
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  SUFFIXES.forEach(([prefix, name], index) => {
    const english = T.en[index];
    const value = values[index];
    if (messageContract(english) !== messageContract(value)) {
      throw new Error(`${locale} ${prefix}${name} changes the message's arguments: ${value}`);
    }
    setMessage(document, prefix + name, value);
  });
  for (const [key, value] of Object.entries(FINANCE[locale] ?? {})) setMessage(document, key, value);
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
