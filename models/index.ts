/**
 * Models Index
 *
 * A convenience barrel, NOT a complete registry. Seven models are reached only
 * through their own module — audit-log, expense, fiscal-period, ai-usage,
 * shipment-job, rate-limit-counter, sms-delivery — because their consumers import them
 * directly, and exporting them here would add names nothing reads.
 *
 * So `await import("@/models")` registers most models with Mongoose, not all
 * of them. Anything that needs EVERY model (`scripts/reset.mjs`, which derives
 * the collections to clear from `mongoose.models`) has to walk `models/*.model.ts`
 * itself rather than trust this file.
 */

export { User } from "./user.model";
export { Vendor } from "./vendor.model";
export { VendorAccessRequest } from "./vendorAccessRequest.model";
export { VendorTaxRequest } from "./vendorTaxRequest.model";
export { VendorApplication } from "./vendorApplication.model";
export { VendorFollow } from "./vendorFollow.model";
export { VendorPlan } from "./vendorPlan.model";
export { VendorSubscription } from "./vendorSubscription.model";
export { VendorSubscriptionPayment } from "./vendorSubscriptionPayment.model";
export { BoostPosition } from "./boostPosition.model";
export { BoostSlotDay } from "./boostSlotDay.model";
export { BoostCampaign } from "./boostCampaign.model";
export { BoostMetricDaily } from "./boostMetricDaily.model";
export { PlatformPayment } from "./platformPayment.model";
export { LedgerEntry } from "./ledger-entry.model";
export { CommissionInvoice } from "./commissionInvoice.model";
export { WebhookEvent } from "./webhookEvent.model";
export { SliderMetricDaily } from "./sliderMetricDaily.model";
export {
  OnboardingTemplate,
  getOnboardingTemplate,
} from "./onboardingTemplate.model";
export { Category } from "./category.model";
export { Brand } from "./brand.model";
export { GlobalVariant } from "./global-variant.model";
export { Product } from "./product.model";
export { BarcodeRegistry } from "./barcode-registry.model";
export { Cart } from "./cart.model";
export { AbandonedCheckout } from "./abandoned-checkout.model";
export {
  CheckoutAttempt,
  CHECKOUT_ATTEMPT_STATUS,
} from "./checkout-attempt.model";
export { Order } from "./order.model";
export { OrderComment } from "./order-comment.model";
export { Shipment } from "./shipment.model";
export { Review } from "./review.model";
export { QuoteRequest } from "./quote-request.model";
export { Wishlist } from "./wishlist.model";
export { Coupon } from "./coupon.model";
export { Notification } from "./notification.model";
export { EmailDelivery } from "./email-delivery.model";
export { PushSubscription } from "./push-subscription.model";
export { PushTicket } from "./push-ticket.model";
export { ShopperUpload } from "./shopper-upload.model";
export { Settings, getSettings, getSettingsLean } from "./settings.model";
export {
  Affiliate,
  AFFILIATE_STATUS,
  AFFILIATE_GROUP,
  AFFILIATE_TAX_STATUS,
  AFFILIATE_TAX_FORM_TYPE,
  type IAffiliate,
  type AffiliateStatus,
  type AffiliateGroup,
  type AffiliateTaxStatus,
  type AffiliateTaxFormType,
} from "./affiliate.model";
export {
  TrackingCode,
  TRACKING_CODE_PROGRAM,
  TRACKING_CODE_STATUS,
  type ITrackingCode,
  type TrackingCodeProgram,
  type TrackingCodeStatus,
} from "./tracking-code.model";
export {
  AffiliateClick,
  type IAffiliateClick,
} from "./affiliate-click.model";
export { AffiliateClickClaim } from "./affiliate-click-claim.model";
export { AffiliateRewardJob } from "./affiliate-reward-job.model";
export { ReferralRewardJob } from "./referral-reward-job.model";
export {
  Referral,
  REFERRAL_STATUS,
  REFERRAL_FRAUD_DECISION,
  REFERRAL_REWARD_TYPE,
  type IReferral,
  type ReferralStatus,
  type ReferralFraudDecision,
  type ReferralRewardType,
} from "./referral.model";
export {
  LoyaltyTransaction,
  LOYALTY_TRANSACTION_KINDS,
  LOYALTY_TRANSACTION_STATES,
  type ILoyaltyTransaction,
  type LoyaltyTransactionKind,
  type LoyaltyTransactionState,
} from "./loyalty-transaction.model";
export {
  LoyaltyLot,
  LOYALTY_LOT_SOURCES,
  type ILoyaltyLot,
  type LoyaltyLotSource,
} from "./loyalty-lot.model";
export {
  AffiliateCommission,
  AFFILIATE_COMMISSION_STATUS,
  AFFILIATE_COMMISSION_REJECTED_REASON,
  AFFILIATE_COMMISSION_EVENT_KIND,
  type IAffiliateCommission,
  type AffiliateCommissionStatus,
  type AffiliateCommissionRejectedReason,
  type AffiliateCommissionEventKind,
} from "./affiliate-commission.model";
export type { ISettingsData } from "./settings.model";
export { CustomerProfile } from "./customer-profile.model";
export { MarketingSuppression } from "./marketing-suppression.model";
export { AdminProfile } from "./admin-profile.model";
export { StaffProfile } from "./staff-profile.model";
export { TeamRole } from "./team-role.model";
export { InventoryLocation } from "./inventory-location.model";
export { LoginAttempt } from "./login-attempts.model";
export { PasswordReset } from "./password-reset.model";
export { Collection } from "./collection.model";
export { Transfer } from "./transfer.model";
export { PaymentTransaction } from "./payment-transaction.model";
export { ReturnRequest } from "./return-request.model";
export { Payout } from "./payout.model";
export {
  AffiliatePayout,
  AFFILIATE_PAYOUT_STATUSES,
  AFFILIATE_PAYOUT_PAID_FROM,
  type IAffiliatePayout,
  type AffiliatePayoutStatus,
  type AffiliatePayoutPaidFrom,
} from "./affiliate-payout.model";
export { VendorRepayment } from "./vendorRepayment.model";
export { Counter, getNextSequence } from "./counter.model";
export { BlogPost } from "./blog-post.model";
export { BlogCategory } from "./blog-category.model";
export { BlogComment } from "./blog-comment.model";
export { BlogNotificationJob } from "./blog-notification-job.model";
export { Menu } from "./menu.model";
export { Slider } from "./slider.model";
export { CampaignBanner } from "./campaign-banner.model";
export { StorePage } from "./store-page.model";
export { SavedSection } from "./saved-section.model";
export { VendorStorePage } from "./vendor-store-page.model";
export { VendorSlider } from "./vendor-slider.model";
export { AISalesConversation } from "./ai-sales-conversation.model";
export { AISalesUsage } from "./ai-sales-usage.model";
export { Conversation } from "./conversation.model";
export { ConversationMessage } from "./conversation-message.model";
export { ConversationContact } from "./conversation-contact.model";
export { ConversationParticipant } from "./conversation-participant.model";
export { ConversationSavedReply } from "./conversation-saved-reply.model";
export { ChannelConnection } from "./channel-connection.model";
export { MessagingWebhookReceipt } from "./messaging-webhook-receipt.model";
export { MessageOutbox } from "./message-outbox.model";
export { WhatsAppTemplate } from "./whatsapp-template.model";
export { PlatformMessagingSettings } from "./platform-messaging-settings.model";
export { CronRun } from "./cron-run.model";
export { ZeroResultSearch } from "./zero-result-search.model";
export { PreorderWaitlist } from "./preorder-waitlist.model";
export { PosRegisterSession } from "./pos-register-session.model";
export { PosQuickKeys } from "./pos-quick-keys.model";
export { RiderProfile } from "./rider-profile.model";
export { DeliveryJob } from "./delivery-job.model";
export { DeliveryChat } from "./delivery-chat.model";
export { DeliveryChatMessage } from "./delivery-chat-message.model";
export { RiderWallet } from "./rider-wallet.model";
export { RiderWalletEntry } from "./rider-wallet-entry.model";
export { RiderCashHandover } from "./rider-cash-handover.model";
export { RiderApplication } from "./rider-application.model";
export { RiderDocument } from "./rider-document.model";
export { RiderInvite } from "./rider-invite.model";
