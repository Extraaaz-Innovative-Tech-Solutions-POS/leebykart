import { readFile, writeFile } from "node:fs/promises";
import { messageContract, setMessage } from "./messages.mjs";

/**
 * One-off: the Finance overview's "Loyalty points" card (`finance.overview.*`):
 * what points did in the period — issued, redeemed, expired or taken back — and
 * what shoppers hold now. The finance screens are translated into English and
 * Bengali only, like the rest, so these are all there is to add.
 * Run once: `node scripts/i18n/add-finance-loyalty-activity-keys.mjs`.
 */

const P = "finance.overview.";
const T = {
  en: {
    loyaltyActivity: "Loyalty points",
    loyaltyActivityHint:
      "Points that became spendable, were spent, ran out or were taken back in this period, and what shoppers hold now. Worth is what a point is worth today.",
    loyaltyPointsCount: "{points, plural, one {# point} other {# points}}",
    loyaltyIssued: "Issued",
    loyaltyIssuedHint:
      "Rewards released after the return window, referral rewards and points the store gave: {orders} from orders, {referrals} from referrals, {gifts} given.",
    loyaltyRedeemed: "Redeemed",
    loyaltyRedeemedHint:
      "Points spent on orders, less those that came back: a checkout that was not completed, or a purchase that was refunded.",
    loyaltyLost: "Expired or taken back",
    loyaltyLostHint:
      "Points that ran out unused ({expired}), and points taken back by refunds or by the store ({takenBack}).",
    loyaltyNoMovement: "No points moved in this period.",
    loyaltyHeldNow: "Held by shoppers now",
    loyaltyHeldNowHint: "What shoppers can spend, including points set aside at a checkout in progress.",
    loyaltyWaiting:
      "{points, plural, one {# more point is} other {# more points are}} waiting for their orders' return windows.",
  },
  bn: {
    loyaltyActivity: "লয়্যালটি পয়েন্ট",
    loyaltyActivityHint:
      "এই সময়ে কত পয়েন্ট খরচের উপযোগী হলো, খরচ হলো, মেয়াদ শেষ হলো বা ফেরত নেওয়া হলো, আর এখন ক্রেতাদের কাছে কত আছে। মূল্য মানে একটা পয়েন্টের আজকের মূল্য।",
    loyaltyPointsCount: "{points, plural, one {# পয়েন্ট} other {# পয়েন্ট}}",
    loyaltyIssued: "প্রদান",
    loyaltyIssuedHint:
      "রিটার্ন সময়ের পরে ছাড়া হওয়া পুরস্কার, রেফারেল পুরস্কার আর স্টোরের দেওয়া পয়েন্ট: অর্ডার থেকে {orders}, রেফারেল থেকে {referrals}, উপহার {gifts}।",
    loyaltyRedeemed: "খরচ হয়েছে",
    loyaltyRedeemedHint:
      "অর্ডারে খরচ হওয়া পয়েন্ট, বাদ দিয়ে যা ফিরে এসেছে: সম্পন্ন না হওয়া চেকআউট অথবা রিফান্ড হওয়া ক্রয়।",
    loyaltyLost: "মেয়াদ শেষ বা ফেরত নেওয়া",
    loyaltyLostHint:
      "ব্যবহার না হয়ে মেয়াদ শেষ হওয়া পয়েন্ট ({expired}) আর রিফান্ড বা স্টোরের ফেরত নেওয়া পয়েন্ট ({takenBack})।",
    loyaltyNoMovement: "এই সময়ে কোনো পয়েন্টের লেনদেন হয়নি।",
    loyaltyHeldNow: "এখন ক্রেতাদের কাছে আছে",
    loyaltyHeldNowHint: "ক্রেতারা যা খরচ করতে পারেন, চলমান চেকআউটে আলাদা করে রাখা পয়েন্টসহ।",
    loyaltyWaiting:
      "{points, plural, one {আরও # পয়েন্ট} other {আরও # পয়েন্ট}} তাদের অর্ডারের রিটার্ন সময়ের অপেক্ষায় আছে।",
  },
};

for (const locale of ["en", "bn"]) {
  const path = `locales/${locale}.json`;
  const document = JSON.parse(await readFile(path, "utf8"));
  for (const [name, value] of Object.entries(T[locale])) {
    if (messageContract(T.en[name]) !== messageContract(value)) {
      throw new Error(`${locale} ${P}${name} changes the message's arguments: ${value}`);
    }
    setMessage(document, P + name, value);
  }
  await writeFile(path, JSON.stringify(document, null, 2) + "\n");
  console.log(`Updated ${path}`);
}
