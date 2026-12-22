import type { RouteEntry } from "@/lib/api-core/registry";
import { riderConfigRoute } from "./config";
import { riderDeleteAccountRoute, riderMeRoute, riderPayoutAccountRoute, riderSetDutyRoute } from "./me";
import {
  riderPayoutCancelRoute,
  riderPayoutDetailRoute,
  riderPayoutListRoute,
  riderPayoutRequestRoute,
} from "./payouts";
import { riderEarningsRoute } from "./earnings";
import {
  riderJobDeliverRoute,
  riderJobDetailRoute,
  riderJobFailRoute,
  riderJobListRoute,
  riderJobOtpRemindRoute,
  riderJobOtpResendRoute,
  riderJobPickupRoute,
  riderJobReturnRoute,
  riderJobRouteRoute,
} from "./jobs";
import { riderWalletEntriesRoute, riderWalletRoute } from "./wallet";
import { riderCashHandoversRoute, riderCashRoute } from "./cash";
import { riderPayPlanRoute } from "./pay-plan";
import { riderDeviceRegisterRoute, riderDeviceUnregisterRoute } from "./devices";
import { riderNotificationListRoute, riderNotificationsMarkReadRoute } from "./notifications";
import { riderUploadRoute } from "./uploads";
import {
  riderApplicationDocumentRoute,
  riderApplicationGetRoute,
  riderApplicationSaveRoute,
  riderApplicationSubmitRoute,
  riderApplicationWithdrawRoute,
} from "./application";
import { riderDocumentListRoute, riderDocumentRenewRoute } from "./documents";
import { riderLocationRoute } from "./location";
import { riderOfferAcceptRoute, riderOfferDeclineRoute, riderOfferListRoute } from "./offers";
import { riderChatListRoute, riderChatMessagesRoute, riderChatReadRoute, riderChatSendRoute } from "./chat";
import { riderTopUpGetRoute, riderTopUpStartRoute } from "./top-ups";

/**
 * Every endpoint of `/api/mobile/rider/v1/{locale}`. Route files never
 * import this — each imports its own entry — so a route's bundle carries its
 * own handler and no other; this list is for the tests and anything that
 * enumerates the API.
 */
export const RIDER_V1_ROUTES: readonly RouteEntry[] = [
  riderConfigRoute,
  riderMeRoute,
  riderDeleteAccountRoute,
  riderSetDutyRoute,
  riderPayoutAccountRoute,
  riderJobListRoute,
  riderJobDetailRoute,
  riderJobRouteRoute,
  riderJobPickupRoute,
  riderJobDeliverRoute,
  riderJobFailRoute,
  riderJobReturnRoute,
  riderJobOtpRemindRoute,
  riderJobOtpResendRoute,
  riderChatListRoute,
  riderChatMessagesRoute,
  riderChatSendRoute,
  riderChatReadRoute,
  riderWalletRoute,
  riderWalletEntriesRoute,
  riderCashRoute,
  riderCashHandoversRoute,
  riderPayPlanRoute,
  riderEarningsRoute,
  riderPayoutListRoute,
  riderPayoutDetailRoute,
  riderPayoutRequestRoute,
  riderPayoutCancelRoute,
  riderDeviceRegisterRoute,
  riderDeviceUnregisterRoute,
  riderNotificationListRoute,
  riderNotificationsMarkReadRoute,
  riderUploadRoute,
  riderApplicationGetRoute,
  riderApplicationSaveRoute,
  riderApplicationDocumentRoute,
  riderApplicationSubmitRoute,
  riderApplicationWithdrawRoute,
  riderDocumentListRoute,
  riderDocumentRenewRoute,
  riderLocationRoute,
  // Delivery v2: in the contract, answering 501 NOT_IMPLEMENTED until their cards land.
  riderOfferListRoute,
  riderOfferAcceptRoute,
  riderOfferDeclineRoute,
  riderTopUpStartRoute,
  riderTopUpGetRoute,
];
