import { ObjectId } from "mongodb";
import { mongoose } from "@/lib/db";
import { connectDB } from "@/lib/db";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { CustomerSidebar } from "@/components/account/customer-sidebar";
import {
  countUnreadNotifications,
  getAccountProfile,
  getAccountSession,
} from "@/lib/customers/account-data";
import { Affiliate, StaffProfile } from "@/models";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { USER_ROLES } from "@/config/app.config";
import { isStaffRole } from "@/lib/access/staff-role";
import { getRoleDashboardPath } from "@/lib/access/role-dashboard";
import { EmailVerificationNotice } from "@/components/auth/email-verification-notice";
import { RouteMessages } from "@/components/language/route-messages";
import { buildLoginUrl, returnPathFromHeaders } from "@/lib/auth/return-path";
import { localeHref } from "@/lib/i18n/locale-routing";
import { ResourceScope } from "@/hooks/use-suspense-resource";

// Canonical, hreflang and robots from the URL being served.
export { generateMetadata } from "@/lib/storefront/request-path-metadata";

interface LayoutProps {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}

async function getAccountStats(userId: string) {
  await connectDB();

  const [profile, user, notificationsCount] = await Promise.all([
    getAccountProfile(userId),
    mongoose.connection.db
      ?.collection("user")
      .findOne({ _id: new ObjectId(userId) }),
    countUnreadNotifications(userId),
  ]);

  return {
    ordersCount: profile?.stats?.totalOrders ?? 0,
    wishlistCount: profile?.stats?.totalWishlistItems ?? 0,
    addressesCount: user?.addresses?.length || 0,
    notificationsCount,
    loyaltyTier: profile?.loyaltyTier ?? "bronze",
    loyaltyPoints: profile?.loyaltyPoints ?? 0,
  };
}

/** The program is on, and either this user already has an Affiliate row or applications are open. */
async function resolveShowAffiliateLink(userId: string): Promise<boolean> {
  const affiliateSettings = await getAffiliateSettings();
  if (!affiliateSettings.enabled) return false;
  if (affiliateSettings.applicationsOpen) return true;
  await connectDB();
  return Boolean(await Affiliate.exists({ userId }));
}

export default async function AccountLayout({ children, params }: LayoutProps) {
  const { locale } = await params;

  // Check authentication
  const requestHeaders = await headers();
  const session = await getAccountSession();

  if (!session) {
    // Send the visitor back to the exact account page (with its query — the
    // inbox arrives with product/vendor chat context) they were heading for.
    redirect(
      await localeHref(
        locale,
        buildLoginUrl(locale, returnPathFromHeaders(requestHeaders) ?? "/account"),
      ),
    );
  }

  // The account area is customer-only. Every staff-side role has its own
  // dashboard; letting them in here would silently create a customer profile
  // for them (getAccountStats → ensureCustomerProfile below).
  const dashboardPath = getRoleDashboardPath(locale, session.user.role);
  if (dashboardPath) {
    if (isStaffRole(session.user.role)) {
      // Deactivated staff keep their role but lose their StaffProfile (or its
      // isActive flag) — the staff area would bounce them to /forbidden. Send
      // them home instead of chaining every /account URL into a 403.
      await connectDB();
      const activeStaff = await StaffProfile.exists({
        userId: session.user.id,
        isActive: true,
      });
      if (!activeStaff) {
        redirect(await localeHref(locale, "/"));
      }
    }
    redirect(await localeHref(locale, dashboardPath));
  }
  if (session.user.role && session.user.role !== USER_ROLES.CUSTOMER) {
    // A future non-customer role without a dashboard mapping still stays out.
    redirect(await localeHref(locale, "/"));
  }

  // Fetch stats for sidebar
  const stats = await getAccountStats(session.user.id);
  const showAffiliateLink = await resolveShowAffiliateLink(session.user.id);

  return (
    // Orders, addresses and the account's own screens: the three namespaces
    // the rest of the storefront does without.
    <RouteMessages namespaces={["account", "orders", "checkout"]}>
      {/* Pages below keep what they fetched for this user between visits (see
          useSuspenseResource), keyed by the id this session was authorised as. */}
      <ResourceScope owner={session.user.id}>
        {/* Back in the shop's own chrome: the storefront header and footer
            carry on around the account area (no `data-account-segment` to
            hide them), and this is just another `.container`-width page,
            the way product listings and the blog are. A card sidebar sits
            beside the content — above it on a phone — instead of the
            admin/vendor/staff dashboards' own collapsible rail. */}
        <div className="container mx-auto px-4 py-6 lg:py-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-7">
            <CustomerSidebar
              locale={locale}
              stats={stats}
              showAffiliateLink={showAffiliateLink}
            />
            <main className="min-w-0 flex-1 space-y-6">
              <EmailVerificationNotice
                email={session.user.email}
                status={session.user.emailVerificationStatus}
                locale={locale}
              />
              {children}
            </main>
          </div>
        </div>
      </ResourceScope>
    </RouteMessages>
  );
}
