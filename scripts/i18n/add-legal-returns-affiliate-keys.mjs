import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the Return and Refund Policy and the Affiliate Program Terms
 * joined the sectioned legal pages. Their contact-card titles on the
 * storefront (`storeLegalPage.contactTitle.*`) and the returns page's name in
 * the admin builder (`admin.contentPageEditor.pages.returns.*`), in all 18
 * locales. Same JSON.parse → mutate → JSON.stringify(data, null, 2) + "\n"
 * shape as the other add-*-keys scripts. Run once:
 * `node scripts/i18n/add-legal-returns-affiliate-keys.mjs`.
 */

const LOCALES = [
  "af", "ar", "bn", "de", "en", "es", "fr", "ha", "hi", "ig", "ja", "nl", "sw", "tr", "xh", "yo", "zh", "zu",
];

const KEYS = [
  "storeLegalPage.contactTitle.returns",
  "storeLegalPage.contactTitle.affiliate-terms",
  "admin.contentPageEditor.pages.returns.title",
  "admin.contentPageEditor.pages.returns.description",
];

const T = {
  en: [
    "Questions about returns?",
    "Questions about the affiliate program?",
    "Return and Refund Policy",
    "Return window, what can be returned and how refunds are paid.",
  ],
  af: [
    "Vrae oor terugsendings?",
    "Vrae oor die geaffilieerde program?",
    "Terugsending- en terugbetalingsbeleid",
    "Terugsendingtydperk, wat teruggestuur kan word en hoe terugbetalings gedoen word.",
  ],
  ar: [
    "أسئلة حول الإرجاع؟",
    "أسئلة حول برنامج التسويق بالعمولة؟",
    "سياسة الإرجاع والاسترداد",
    "مدة الإرجاع وما يمكن إرجاعه وكيف تُدفع المبالغ المستردة.",
  ],
  bn: [
    "রিটার্ন নিয়ে প্রশ্ন আছে?",
    "অ্যাফিলিয়েট প্রোগ্রাম নিয়ে প্রশ্ন আছে?",
    "রিটার্ন ও রিফান্ড নীতি",
    "রিটার্নের সময়সীমা, কী ফেরত দেওয়া যায় এবং রিফান্ড কীভাবে দেওয়া হয়।",
  ],
  de: [
    "Fragen zu Rücksendungen?",
    "Fragen zum Partnerprogramm?",
    "Rückgabe- und Erstattungsrichtlinie",
    "Rückgabefrist, was zurückgegeben werden kann und wie Erstattungen ausgezahlt werden.",
  ],
  es: [
    "¿Preguntas sobre devoluciones?",
    "¿Preguntas sobre el programa de afiliados?",
    "Política de devoluciones y reembolsos",
    "Plazo de devolución, qué se puede devolver y cómo se pagan los reembolsos.",
  ],
  fr: [
    "Des questions sur les retours ?",
    "Des questions sur le programme d’affiliation ?",
    "Politique de retour et de remboursement",
    "Délai de retour, ce qui peut être retourné et comment les remboursements sont versés.",
  ],
  ha: [
    "Kana da tambayoyi game da mayar da kaya?",
    "Kana da tambayoyi game da shirin haɗin gwiwa?",
    "Manufar Mayar da Kaya da Maido da Kuɗi",
    "Lokacin mayar da kaya, abin da za a iya mayarwa da yadda ake biyan kuɗin da aka maido.",
  ],
  hi: [
    "रिटर्न के बारे में सवाल हैं?",
    "एफ़िलिएट प्रोग्राम के बारे में सवाल हैं?",
    "रिटर्न और रिफ़ंड नीति",
    "रिटर्न की अवधि, क्या लौटाया जा सकता है और रिफ़ंड कैसे दिए जाते हैं।",
  ],
  ig: [
    "Ị nwere ajụjụ gbasara ịlaghachi ngwa?",
    "Ị nwere ajụjụ gbasara mmemme mmekọ?",
    "Iwu Ịlaghachi Ngwa na Nkwụghachi Ego",
    "Oge ịlaghachi ngwa, ihe enwere ike ịlaghachi na otu esi akwụghachi ego.",
  ],
  ja: [
    "返品についてご質問はありますか？",
    "アフィリエイトプログラムについてご質問はありますか？",
    "返品・返金ポリシー",
    "返品期間、返品できる商品、返金の方法。",
  ],
  nl: [
    "Vragen over retourneren?",
    "Vragen over het affiliateprogramma?",
    "Retour- en terugbetalingsbeleid",
    "Retourtermijn, wat geretourneerd kan worden en hoe terugbetalingen gaan.",
  ],
  sw: [
    "Una maswali kuhusu kurejesha bidhaa?",
    "Una maswali kuhusu mpango wa ushirika?",
    "Sera ya Kurejesha na Kurudisha Pesa",
    "Muda wa kurejesha, kinachoweza kurejeshwa na jinsi pesa zinavyorudishwa.",
  ],
  tr: [
    "İadelerle ilgili sorularınız mı var?",
    "Ortaklık programıyla ilgili sorularınız mı var?",
    "İade ve Geri Ödeme Politikası",
    "İade süresi, nelerin iade edilebileceği ve geri ödemelerin nasıl yapıldığı.",
  ],
  xh: [
    "Unemibuzo malunga nokubuyisa?",
    "Unemibuzo malunga nenkqubo yamahlakani?",
    "Umgaqo-nkqubo Wokubuyisa Nokubuyiselwa Imali",
    "Ixesha lokubuyisa, into enokubuyiswa nendlela imali ebuyiselwa ngayo.",
  ],
  yo: [
    "Ṣé o ní ìbéèrè nípa ìdápadà?",
    "Ṣé o ní ìbéèrè nípa ètò alábàáṣiṣẹ́pọ̀?",
    "Ìlànà Ìdápadà àti Ìsanpadà",
    "Àkókò ìdápadà, ohun tí a lè dá padà àti bí a ṣe ń san owó padà.",
  ],
  zh: [
    "对退货有疑问？",
    "对联盟计划有疑问？",
    "退货与退款政策",
    "退货期限、可退货的商品以及退款方式。",
  ],
  zu: [
    "Unemibuzo mayelana nokubuyisa?",
    "Unemibuzo mayelana nohlelo lokuhlanganyela?",
    "Inqubomgomo Yokubuyisa Nokubuyiselwa Imali",
    "Isikhathi sokubuyisa, okungabuyiswa nendlela imali ebuyiselwa ngayo.",
  ],
};

for (const locale of LOCALES) {
  const values = T[locale];
  if (!values || values.length !== KEYS.length) throw new Error(`${locale}: expected ${KEYS.length} strings`);
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  KEYS.forEach((key, index) => {
    if (messageContract(T.en[index]) !== messageContract(values[index])) {
      throw new Error(`${locale} ${key} changes the message's arguments: ${values[index]}`);
    }
    setMessage(document, key, values[index]);
  });
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
