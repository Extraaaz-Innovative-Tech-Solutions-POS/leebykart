import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the admin Customer -> Loyalty tab (`admin.customerLoyalty.*`) — the
 * points a customer holds, what waits, the tier and the points that end, the
 * history, and the dialog an admin adjusts points in. The admin screens are
 * translated into English and Bengali only, like the finance ones, so these are
 * all there is to add; any other language falls back to the English text.
 * Run once: `node scripts/i18n/add-customer-loyalty-tab-keys.mjs`.
 */

const P = "admin.customerLoyalty.";

const T = {
  en: {
    title: "Loyalty points",
    adjustPoints: "Adjust points",
    loadFailed: "Could not load this customer's points.",
    available: "Available to spend",
    waiting: "Waiting to be released",
    earnedInWindow: "Earned in the last {months, plural, one {# month} other {# months}}",
    countsTowardTierLabel: "Count toward the tier",
    tierMore: "{points, plural, one {# more point} other {# more points}} to {tier}",
    tierTop: "Top tier",
    tierFromPoints: "Tier, from the points that count",
    tierBonus: "earns {percent}% more points",
    "tiers.bronze": "Bronze",
    "tiers.silver": "Silver",
    "tiers.gold": "Gold",
    "tiers.platinum": "Platinum",
    expiringTitle: "Points that expire",
    lotLeft: "{remaining} of {points} left",
    lotGiven: "{source} · given {date}",
    lotExpires: "Expires {date}",
    "lotSources.order": "Earned on an order",
    "lotSources.referral": "Referral reward",
    "lotSources.adjustment": "Given by the store",
    "lotSources.opening": "Balance carried over",
    "lotSources.restore": "Given back",
    "lotSources.other": "Points",
    owes: "Owes {points, plural, one {# point} other {# points}}. A refund took back points the customer had already spent. Their next points pay it off first, and they cannot spend points until then.",
    orderRef: "Order {number}",
    "kinds.order_pending": "Earned on an order, waiting for delivery and the return window",
    "kinds.order_release": "Released: now available to spend",
    "kinds.order_reverse": "Changed for a refund",
    "kinds.referral": "Referral reward",
    "kinds.adjustment": "Changed by the store",
    "kinds.opening": "Balance carried over when spendable points were introduced",
    "kinds.redemption": "Spent on an order",
    "kinds.redemption_release": "Given back: the order was not paid",
    "kinds.redemption_restore": "Given back with a refund",
    "kinds.expiry": "Expired: not used in time",
    "kinds.other": "Points",
    "dialog.title": "Adjust points",
    "dialog.description":
      "Adds to or takes from the points the customer can spend now. It is recorded with your name and the reason below.",
    "dialog.change": "Change",
    "dialog.give": "Give points",
    "dialog.take": "Take points back",
    "dialog.points": "Points",
    "dialog.reason": "Reason",
    "dialog.reasonPlaceholder": "Points missed on order #1042",
    "dialog.countsTowardTier": "Also count these toward the customer's tier",
    "dialog.countsTowardTierHint":
      "Leave off for goodwill; turn on to correct points an order should have earned.",
    "dialog.cancel": "Cancel",
    "dialog.save": "Save",
    "toast.enterPoints": "Enter how many points to change",
    "toast.enterReason": "Say why the points are being changed",
    "toast.updated": "Points updated",
    "toast.failed": "Could not change the points",
  },
  bn: {
    title: "লয়্যালটি পয়েন্ট",
    adjustPoints: "পয়েন্ট সমন্বয়",
    loadFailed: "এই গ্রাহকের পয়েন্ট লোড করা যায়নি।",
    available: "খরচের জন্য আছে",
    waiting: "রিলিজের অপেক্ষায়",
    earnedInWindow: "গত {months, plural, one {মাসে} other {# মাসে}} অর্জিত",
    countsTowardTierLabel: "টিয়ারের জন্য গণনা হয়",
    tierMore: "{tier} টিয়ারে পৌঁছাতে আরও {points, plural, one {# পয়েন্ট} other {# পয়েন্ট}} দরকার",
    tierTop: "সর্বোচ্চ টিয়ার",
    tierFromPoints: "যে পয়েন্ট গণনা হয় তা থেকে টিয়ার",
    tierBonus: "প্রতিটি অর্ডারে {percent}% বেশি পয়েন্ট পায়",
    "tiers.bronze": "ব্রোঞ্জ",
    "tiers.silver": "সিলভার",
    "tiers.gold": "গোল্ড",
    "tiers.platinum": "প্লাটিনাম",
    expiringTitle: "যে পয়েন্টের মেয়াদ শেষ হবে",
    lotLeft: "{points}-এর মধ্যে {remaining} বাকি",
    lotGiven: "{source} · দেওয়া হয়েছে {date}",
    lotExpires: "মেয়াদ শেষ {date}",
    "lotSources.order": "একটি অর্ডারে অর্জিত",
    "lotSources.referral": "রেফারেল পুরস্কার",
    "lotSources.adjustment": "স্টোরের দেওয়া",
    "lotSources.opening": "ব্যালেন্স আনা হয়েছে",
    "lotSources.restore": "ফেরত দেওয়া",
    "lotSources.other": "পয়েন্ট",
    owes: "{points, plural, one {# পয়েন্ট} other {# পয়েন্ট}} বকেয়া। একটি রিফান্ডে গ্রাহকের আগে খরচ করা পয়েন্ট ফেরত নেওয়া হয়েছে। তার পরবর্তী পয়েন্ট আগে এটি শোধ করবে, আর তার আগে পয়েন্ট খরচ করা যাবে না।",
    orderRef: "অর্ডার {number}",
    "kinds.order_pending": "একটি অর্ডারে অর্জিত, ডেলিভারি ও রিটার্নের সময়ের অপেক্ষায়",
    "kinds.order_release": "রিলিজ হয়েছে: এখন খরচ করা যাবে",
    "kinds.order_reverse": "রিফান্ডের কারণে বদলেছে",
    "kinds.referral": "রেফারেল পুরস্কার",
    "kinds.adjustment": "স্টোর বদলেছে",
    "kinds.opening": "খরচযোগ্য পয়েন্ট চালুর সময় ব্যালেন্স আনা হয়েছে",
    "kinds.redemption": "একটি অর্ডারে খরচ হয়েছে",
    "kinds.redemption_release": "ফেরত দেওয়া হয়েছে: অর্ডারের পেমেন্ট হয়নি",
    "kinds.redemption_restore": "রিফান্ডের সাথে ফেরত দেওয়া হয়েছে",
    "kinds.expiry": "মেয়াদ শেষ: সময়মতো ব্যবহার করা হয়নি",
    "kinds.other": "পয়েন্ট",
    "dialog.title": "পয়েন্ট সমন্বয়",
    "dialog.description":
      "গ্রাহক এখন যে পয়েন্ট খরচ করতে পারেন তাতে যোগ বা বিয়োগ করে। আপনার নাম ও নিচের কারণসহ লেখা থাকবে।",
    "dialog.change": "পরিবর্তন",
    "dialog.give": "পয়েন্ট দিন",
    "dialog.take": "পয়েন্ট ফেরত নিন",
    "dialog.points": "পয়েন্ট",
    "dialog.reason": "কারণ",
    "dialog.reasonPlaceholder": "অর্ডার #1042-এ পয়েন্ট বাদ পড়েছিল",
    "dialog.countsTowardTier": "গ্রাহকের টিয়ারের জন্যও গণনা করুন",
    "dialog.countsTowardTierHint":
      "সৌজন্যের জন্য হলে বন্ধ রাখুন; কোনো অর্ডারে পাওয়া উচিত ছিল এমন পয়েন্ট ঠিক করতে হলে চালু করুন।",
    "dialog.cancel": "বাতিল",
    "dialog.save": "সংরক্ষণ",
    "toast.enterPoints": "কত পয়েন্ট বদলাবেন তা লিখুন",
    "toast.enterReason": "কেন পয়েন্ট বদলানো হচ্ছে তা লিখুন",
    "toast.updated": "পয়েন্ট আপডেট হয়েছে",
    "toast.failed": "পয়েন্ট বদলানো যায়নি",
  },
};

const english = Object.keys(T.en);
for (const locale of Object.keys(T)) {
  const keys = Object.keys(T[locale]);
  if (keys.length !== english.length || keys.some((key, index) => key !== english[index])) {
    throw new Error(`${locale}: keys differ from English`);
  }
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  for (const key of english) {
    if (messageContract(T.en[key]) !== messageContract(T[locale][key])) {
      throw new Error(`${locale} ${key} changes the message's arguments: ${T[locale][key]}`);
    }
    setMessage(document, P + key, T[locale][key]);
  }
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
