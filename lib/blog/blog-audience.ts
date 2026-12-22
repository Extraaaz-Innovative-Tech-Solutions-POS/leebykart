import "server-only";

import { Types } from "mongoose";
import {
  MARKETING_CONSENT_SOURCE,
  MARKETING_CONSENT_STATE,
  USER_ACCOUNT_STATUS,
} from "@/config/app.config";
import { isValidLocale } from "@/config/i18n.config";
import { isCustomerAccount } from "@/lib/access/customer-account";
import {
  emailConsentStateFilter,
  getMarketingSuppressions,
} from "@/lib/customers/marketing-consent";
import { connectDB } from "@/lib/db";
import { CustomerProfile, User } from "@/models";

/**
 * Who gets an email about a new blog post: the store's one marketing list.
 *
 * Everyone on it who is subscribed, except those a customer import put there.
 * Imported customers never asked this store for anything, so a post is not the
 * first thing they should hear from it. They join by subscribing themselves,
 * which replaces the record's source.
 */

interface AudienceAccount {
  _id: Types.ObjectId;
  email?: string;
  role?: string;
  roles?: string[];
  status?: string;
}

export interface BlogAudienceMember {
  email: string;
  /** Empty when the customer has no saved language: the store's default then. */
  locale?: string;
}

function audienceFilter(): Record<string, unknown> {
  return {
    ...emailConsentStateFilter(MARKETING_CONSENT_STATE.SUBSCRIBED),
    "emailMarketing.source": { $ne: MARKETING_CONSENT_SOURCE.IMPORT },
  };
}

/** Banned, deactivated, or a team member's or seller's login: not on this list. */
function mayReceive(account: AudienceAccount | null | undefined): boolean {
  if (!account || !isCustomerAccount(account)) return false;
  return !account.status || account.status === USER_ACCOUNT_STATUS.ACTIVE;
}

/** How many a post would go to, for the post form. */
export async function countBlogAudience(): Promise<number> {
  await connectDB();
  return CustomerProfile.countDocuments(audienceFilter());
}

/** Everyone on the list, a batch at a time, so a large list stays out of memory. */
export async function forEachBlogAudienceBatch(
  size: number,
  visit: (members: BlogAudienceMember[]) => Promise<void>,
): Promise<void> {
  await connectDB();
  type Row = {
    email?: string;
    userId?: Types.ObjectId;
    preferredLanguage?: string;
  };
  const toMembers = async (rows: Row[]): Promise<BlogAudienceMember[]> => {
    const userIds = rows.flatMap((row) => (row.userId ? [row.userId] : []));
    const accounts = userIds.length
      ? await User.find({ _id: { $in: userIds } })
          .select("email role roles status")
          .lean<AudienceAccount[]>()
      : [];
    const accountById = new Map(accounts.map((user) => [String(user._id), user]));
    return rows.flatMap((row) => {
      const account = row.userId ? accountById.get(String(row.userId)) : null;
      if (row.userId && !mayReceive(account)) return [];
      const email = (account?.email ?? row.email)?.trim().toLowerCase();
      if (!email) return [];
      const locale = row.preferredLanguage;
      return [{ email, locale: locale && isValidLocale(locale) ? locale : undefined }];
    });
  };

  const cursor = CustomerProfile.find(audienceFilter())
    .select("email userId preferredLanguage")
    .lean<Row[]>()
    .cursor({ batchSize: size });
  let rows: Row[] = [];
  for await (const row of cursor) {
    rows.push(row as unknown as Row);
    if (rows.length >= size) {
      await visit(await toMembers(rows));
      rows = [];
    }
  }
  if (rows.length > 0) await visit(await toMembers(rows));
}

/**
 * Whether this address may still be emailed about a post, asked again just
 * before each send: they may have left the list since the post was queued.
 */
export async function isInBlogAudience(email: string): Promise<boolean> {
  await connectDB();
  const account = await User.findOne({ email })
    .select("email role roles status")
    .lean<AudienceAccount | null>();
  if (account && !mayReceive(account)) return false;
  const profile = await CustomerProfile.exists({
    $and: [
      account ? { userId: account._id } : { isGuest: true, email },
      audienceFilter(),
    ],
  });
  if (!profile) return false;
  return !(await getMarketingSuppressions([email])).has(email);
}
