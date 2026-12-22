import { formatCurrency } from "@/lib/intl/money";
import { appBaseUrl } from "@/lib/app-url";
import { sendStoreCreditIssuedEmail } from "@/lib/email/store-credit-emails";
import { createNotification } from "@/lib/notifications/notifications";
import { NotificationType } from "@/models/notification.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { customerLocale, deliveryCopy } from "./copy";

/**
 * The customer told that the change from their cash delivery is in their
 * wallet (delivery v2 plan §6.2 M2c): an in-app notice and push, and the
 * receipt by email, in their own language. Sent once per credit lot, however
 * often it is asked. A message never fails the delivery that caused it.
 */
export async function notifyCustomerOfChange(params: {
  customerUserId: string;
  /** The store credit lot the change became: the notice is sent once per lot. */
  lotId: string;
  orderId: unknown;
  orderNumber?: string | null;
  amount: number;
  currency: string;
}): Promise<void> {
  try {
    const locale = await customerLocale(params.customerUserId);
    const say = await deliveryCopy(locale);
    const values = {
      order: params.orderNumber ?? "",
      amount: formatCurrency(params.amount, params.currency, locale),
    };
    await createNotification({
      userId: params.customerUserId,
      type: NotificationType.STORE_CREDIT,
      title: say("customer.changeAdded.title"),
      message: say("customer.changeAdded.message", values),
      link: "/account/store-credit",
      data: { lotId: params.lotId, orderId: String(params.orderId), orderNumber: params.orderNumber ?? undefined },
      dedupe: { type: NotificationType.STORE_CREDIT, "data.lotId": params.lotId },
    });
    const user = await User.findById(params.customerUserId)
      .select("name email")
      .lean<{ name?: string; email?: string } | null>();
    if (user?.email) {
      await sendStoreCreditIssuedEmail(
        {
          to: user.email,
          customerName: user.name,
          amount: params.amount,
          currency: params.currency,
          expiresAt: null,
          reason: "cash_change",
          note: params.orderNumber ? `Order #${params.orderNumber}` : undefined,
          accountUrl: `${appBaseUrl()}/account/store-credit`,
        },
        await getSettings(),
        `store-credit:${params.lotId}`,
      );
    }
  } catch (error) {
    console.error("Failed to tell the customer their change was added to their wallet", params.orderId, error);
  }
}
