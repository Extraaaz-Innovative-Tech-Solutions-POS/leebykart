import "server-only";

import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { Types } from "mongoose";
import type Stripe from "stripe";
import { ValidationError } from "@/lib/api/errors";
import { audit } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { appBaseUrl } from "@/lib/app-url";
import { assertTopUpAmount, creditRiderTopUp, failRiderTopUp, topUpOffer } from "@/lib/delivery/top-ups";
import { CHECKOUT_GATEWAY_IDS, CHECKOUT_GATEWAY_LABELS, type CheckoutGatewayId } from "@/lib/payments/checkout-gateway-ids";
import { resolveCheckoutGatewayReadiness } from "@/lib/payments/checkout-gateways";
import { assertPaymentMethodSettles } from "@/lib/payments/gateway-currencies";
import { buildGatewayReturnUrl } from "@/lib/payments/gateway-return-bridge";
import { BKASH_CALLBACK_PATH } from "@/lib/payments/bkash-return";
import { PAYMATE_RETURN_PATH } from "@/lib/payments/paymate-return";
import { SSLCOMMERZ_RETURN_PATH } from "@/lib/payments/sslcommerz-return";
import {
  fromStripeAmount,
  getStripeForSecretKey,
  isStripeSecretKeyConfigured,
  toStripeAmount,
} from "@/lib/payments/stripe";
import {
  resolveBkashCredentials,
  resolveIotecCredentials,
  resolveMtnMomoCredentials,
  resolveOrangeMoneyCredentials,
  resolvePaymateCredentials,
  resolvePayPalCredentials,
  resolvePaystackCredentials,
  resolvePesapalCredentials,
  resolveRazorpayCredentials,
  resolveSslcommerzCredentials,
  resolveStripeCredentials,
} from "@/lib/settings/credentials";
import { RIDER_TOP_UP_METHOD, RIDER_TOP_UP_STATUS, RiderTopUp, type IRiderTopUp } from "@/models/rider-top-up.model";
import { getSettings, type ISettingsData } from "@/models/settings.model";

/**
 * A rider paying money into their own wallet online (PLAN §6.2 M2a): a payment
 * attempt (`RiderTopUp`, pending) on one of the store's gateways, the
 * gateway's hosted page in a browser session (or, for a mobile-money push, a
 * prompt on the rider's phone), then settlement by whichever comes first: the
 * rider's app reading `GET /wallet/top-ups/{id}` (which asks the gateway) or
 * the gateway's webhook. Both end in `creditRiderTopUp`, which posts the entry
 * once.
 *
 * Every online gateway the store has takes one, with the credentials it
 * already holds; the store chooses which in `riderPay.topUps.gateways` and the
 * rider picks among those. The top-up is written BEFORE the gateway is asked,
 * under our own reference wherever the gateway lets us choose it, so a
 * notification that outruns the request still finds it, and a push already on
 * the rider's phone is never money nothing recorded.
 */

/** Metadata kind on Stripe, so the webhook can tell a top-up from a checkout. */
export const RIDER_TOP_UP_CHECKOUT_KIND = "rider_top_up";

/**
 * Our reference on the gateways that take one as it is (Paystack, Pesapal,
 * ioTec, Orange Money, MTN MoMo, Razorpay): `rtu_<top-up id>`, which is how
 * their notifications tell a top-up from an order. SSLCommerz, bKash and
 * PayMate use their own prefixed kinds (`slr-`, `bkr-`, `pmr-`).
 */
export const RIDER_TOP_UP_REFERENCE_PREFIX = "rtu_";

export const isRiderTopUpReference = (reference: unknown) =>
  typeof reference === "string" && reference.startsWith(RIDER_TOP_UP_REFERENCE_PREFIX);

/** Gateways paid by approving a prompt on the phone: no page opens. */
const PHONE_PROMPT_GATEWAYS: ReadonlySet<CheckoutGatewayId> = new Set(["mtn_momo", "iotec"]);

const DESCRIPTION = "Wallet top-up";

type Settings = Pick<ISettingsData, "general" | "payment" | "riderPay">;

/** The gateways a rider can pay a top-up through now: allowed by the store, switched on and ready. */
export function availableTopUpGateways(settings: Settings): CheckoutGatewayId[] {
  const allowed = settings.riderPay?.topUps?.gateways ?? [];
  const readiness = resolveCheckoutGatewayReadiness(settings);
  return CHECKOUT_GATEWAY_IDS.filter(
    (gateway) =>
      allowed.includes(gateway) &&
      Boolean((settings.payment as unknown as Record<string, { enabled?: boolean } | undefined> | undefined)?.[gateway]?.enabled) &&
      readiness[gateway].ready,
  );
}

/** What `GET /wallet` offers: left out when top-ups are off or no gateway can take one. */
export function riderTopUpOffer(settings: Settings) {
  return topUpOffer(
    settings.riderPay?.topUps,
    availableTopUpGateways(settings).map((id) => ({
      id,
      name: CHECKOUT_GATEWAY_LABELS[id],
      approveOnPhone: PHONE_PROMPT_GATEWAYS.has(id),
    })),
  );
}

function paypalApprovalUrl(orderId: string, mode: string): string {
  return `https://www.${mode === "live" ? "" : "sandbox."}paypal.com/checkoutnow?token=${encodeURIComponent(orderId)}`;
}

function stripeFor(settings: Settings) {
  const secretKey = resolveStripeCredentials(settings.payment?.stripe).secretKey;
  if (!isStripeSecretKeyConfigured(secretKey)) throw new ValidationError("Card payments are not configured");
  return getStripeForSecretKey(secretKey);
}

/** Where a gateway sends the rider after paying or backing out: the store page that hands them back to the app. */
export const RIDER_TOP_UP_RETURN_PATH = "/rider-top-up";

const returnUrl = (topUpId: string, outcome: "paid" | "cancelled") =>
  `${appBaseUrl()}${RIDER_TOP_UP_RETURN_PATH}?id=${topUpId}&outcome=${outcome}`;

/** A gateway that posts the payer back cross-site goes through its bridge to the same page. */
const bridgedReturnUrl = (bridgePath: string, topUpId: string) =>
  buildGatewayReturnUrl({
    bridgePath,
    successUrl: returnUrl(topUpId, "paid"),
    failureUrl: returnUrl(topUpId, "cancelled"),
  });

/** Who is paying, as the gateways that ask want it. */
export interface TopUpPayer {
  email?: string;
  phone?: string;
  name?: string;
}

/** What the rider's app is answered: the page to open, or a prompt to approve on the phone. */
export interface TopUpStartResult {
  id: string;
  checkoutUrl: string;
  approveOnPhone?: boolean;
}

/** The gateway ids a top-up keeps once its payment is open. */
type GatewayPatch = Partial<Pick<IRiderTopUp, "reference" | "paymentId" | "payToken" | "notifToken">>;

/**
 * One gateway's way to open a payment, made once its inputs are checked:
 * what is stored with the top-up before the gateway is asked (our reference,
 * MTN's X-Reference-Id), then the call itself and what it answers.
 */
interface TopUpOpener {
  reference?: string;
  paymentId?: string;
  open: () => Promise<{ checkoutUrl?: string; patch?: GatewayPatch }>;
}

function requireEmail(payer: TopUpPayer): string {
  if (!payer.email) throw new ValidationError("Your account has no email address to pay with.");
  return payer.email;
}

/**
 * Checks what this gateway needs of the rider and the amount, and says how to
 * open the payment. Throws a ValidationError, before anything is written, for
 * anything the rider can fix (a missing phone or email, an amount the gateway
 * refuses).
 */
async function prepareOpener(params: {
  gateway: CheckoutGatewayId;
  id: string;
  amount: number;
  currency: string;
  riderId: string;
  payer: TopUpPayer;
  settings: Settings;
}): Promise<TopUpOpener> {
  const { gateway, id, amount, currency, payer, settings } = params;
  const ours = `${RIDER_TOP_UP_REFERENCE_PREFIX}${id}`;
  const name = payer.name?.trim() || "Rider";

  switch (gateway) {
    case "stripe":
      return {
        open: async () => {
          const session = await stripeFor(settings).checkout.sessions.create(
            {
              mode: "payment",
              line_items: [
                {
                  quantity: 1,
                  price_data: {
                    currency: currency.toLowerCase(),
                    unit_amount: toStripeAmount(amount, currency),
                    product_data: { name: DESCRIPTION },
                  },
                },
              ],
              client_reference_id: id,
              ...(payer.email ? { customer_email: payer.email } : {}),
              metadata: { kind: RIDER_TOP_UP_CHECKOUT_KIND, topUpId: id, riderId: params.riderId },
              payment_intent_data: { metadata: { kind: RIDER_TOP_UP_CHECKOUT_KIND, topUpId: id } },
              success_url: returnUrl(id, "paid"),
              cancel_url: returnUrl(id, "cancelled"),
            },
            { idempotencyKey: `rider-topup:${id}` },
          );
          if (!session.url) throw new Error("Stripe gave no payment page.");
          return { checkoutUrl: session.url, patch: { reference: session.id } };
        },
      };

    case "paypal":
      return {
        open: async () => {
          const creds = resolvePayPalCredentials(settings.payment?.paypal);
          const { createPayPalOrder } = await import("@/lib/payments/paypal");
          const order = await createPayPalOrder({
            creds: { clientId: creds.clientId ?? "", clientSecret: creds.clientSecret ?? "", mode: creds.mode },
            currency,
            total: amount,
            returnUrl: returnUrl(id, "paid"),
            cancelUrl: returnUrl(id, "cancelled"),
            referenceId: `TOPUP-${id}`,
          });
          return { checkoutUrl: order.approvalUrl, patch: { reference: order.orderId } };
        },
      };

    case "paystack": {
      const email = requireEmail(payer);
      return {
        reference: ours,
        open: async () => {
          const { initializePaystackTransaction } = await import("@/lib/payments/paystack");
          const paystack = resolvePaystackCredentials(settings.payment?.paystack);
          const started = await initializePaystackTransaction({
            creds: { secretKey: paystack.secretKey ?? "", publicKey: paystack.publicKey },
            email,
            amount,
            currency,
            reference: ours,
            callbackUrl: returnUrl(id, "paid"),
            metadata: { kind: RIDER_TOP_UP_CHECKOUT_KIND, topUpId: id },
          });
          return { checkoutUrl: started.authorization_url };
        },
      };
    }

    case "razorpay":
      return {
        reference: ours,
        open: async () => {
          const { createRazorpayPaymentLink, getRazorpayCredentials } = await import("@/lib/payments/razorpay");
          const link = await createRazorpayPaymentLink({
            creds: getRazorpayCredentials(resolveRazorpayCredentials(settings.payment?.razorpay)),
            amount,
            currency,
            referenceId: ours,
            description: DESCRIPTION,
            callbackUrl: returnUrl(id, "paid"),
            customer: { name, ...(payer.email ? { email: payer.email } : {}), ...(payer.phone ? { contact: payer.phone } : {}) },
          });
          return { checkoutUrl: link.short_url, patch: { paymentId: link.id } };
        },
      };

    case "pesapal": {
      const { getPesapalCredentials, normalizePesapalCountryCode, submitPesapalOrder } = await import("@/lib/payments/pesapal");
      const creds = getPesapalCredentials(resolvePesapalCredentials(settings.payment?.pesapal));
      const ipnId = creds.ipnId;
      if (!ipnId) throw new ValidationError("Pesapal is not set up to take top-ups yet.");
      const [first, ...rest] = name.split(/\s+/).filter(Boolean);
      return {
        reference: ours,
        open: async () => {
          const order = await submitPesapalOrder({
            creds,
            merchantReference: ours,
            currency,
            amount,
            description: DESCRIPTION,
            callbackUrl: returnUrl(id, "paid"),
            cancellationUrl: returnUrl(id, "cancelled"),
            notificationId: ipnId,
            billingAddress: {
              email_address: payer.email,
              phone_number: payer.phone,
              country_code: normalizePesapalCountryCode(undefined),
              first_name: first || "Rider",
              last_name: rest.join(" ") || first || "Rider",
            },
          });
          if (!order.order_tracking_id || !order.redirect_url || order.merchant_reference !== ours) {
            throw new Error("Pesapal returned an invalid order response");
          }
          return { checkoutUrl: order.redirect_url, patch: { paymentId: order.order_tracking_id } };
        },
      };
    }

    case "iotec": {
      const { IOTEC_MIN_AMOUNT, getIotecCredentials, normalizeUgandaMsisdn, submitIotecCollection } = await import(
        "@/lib/payments/iotec"
      );
      if (!Number.isInteger(amount) || amount < IOTEC_MIN_AMOUNT) {
        throw new ValidationError({ amount: [`ioTec Pay takes whole amounts of at least ${IOTEC_MIN_AMOUNT} ${currency}.`] });
      }
      const msisdn = normalizeUgandaMsisdn(payer.phone);
      if (!msisdn) throw new ValidationError({ phone: ["Enter the Ugandan mobile money number to pay from."] });
      return {
        reference: ours,
        open: async () => {
          const collection = await submitIotecCollection({
            creds: getIotecCredentials(resolveIotecCredentials(settings.payment?.iotec)),
            externalId: ours,
            currency,
            amount,
            payer: msisdn,
            payerName: name,
            payerNote: DESCRIPTION,
          });
          if (!collection.id) throw new Error("ioTec returned an invalid collection response");
          return { patch: { paymentId: collection.id } };
        },
      };
    }

    case "orange_money":
      return {
        reference: ours,
        open: async () => {
          const { getOrangeMoneyCredentials, orangeMoneyChargeCurrency, submitOrangeMoneyPayment } = await import(
            "@/lib/payments/orange-money"
          );
          const creds = getOrangeMoneyCredentials(resolveOrangeMoneyCredentials(settings.payment?.orange_money));
          const payment = await submitOrangeMoneyPayment({
            creds,
            orderId: ours,
            amount,
            currency: orangeMoneyChargeCurrency(creds.mode, currency),
            returnUrl: returnUrl(id, "paid"),
            cancelUrl: returnUrl(id, "cancelled"),
            notifUrl: `${appBaseUrl()}/api/payments/orange-money/callback`,
            reference: DESCRIPTION,
          });
          // The pay token exists only in this answer, and without it the
          // payment can never be read: stored before the page is handed out.
          return {
            checkoutUrl: payment.payment_url,
            patch: { payToken: payment.pay_token, notifToken: payment.notif_token },
          };
        },
      };

    case "mtn_momo": {
      const { getMtnMomoCredentials, mtnMomoCallbackUrl, mtnMomoChargeCurrency, normalizeMtnMomoMsisdn, requestMtnMomoPayment } =
        await import("@/lib/payments/mtn-momo");
      const creds = getMtnMomoCredentials(resolveMtnMomoCredentials(settings.payment?.mtn_momo));
      const msisdn = normalizeMtnMomoMsisdn(payer.phone, creds.targetEnvironment);
      if (!msisdn) throw new ValidationError({ phone: ["Enter the MTN mobile money number to pay from."] });
      // requesttopay answers no id: ours goes on the top-up before the prompt
      // can exist anywhere.
      const referenceId = randomUUID();
      return {
        reference: ours,
        paymentId: referenceId,
        open: async () => {
          await requestMtnMomoPayment({
            creds,
            referenceId,
            amount,
            currency: mtnMomoChargeCurrency(creds.mode, currency),
            externalId: ours,
            payerMsisdn: msisdn,
            payerMessage: DESCRIPTION,
            payeeNote: ours,
            callbackUrl: mtnMomoCallbackUrl(creds),
          });
          return {};
        },
      };
    }

    case "sslcommerz": {
      const [{ buildSslcommerzTranId, createSslcommerzSession, getSslcommerzCredentials }, { assertSslcommerzAmount, sslcommerzAddress, sslcommerzPhone }] =
        await Promise.all([import("@/lib/payments/sslcommerz"), import("@/lib/payments/sslcommerz-session")]);
      assertSslcommerzAmount(amount);
      const email = requireEmail(payer);
      const phone = sslcommerzPhone(payer.phone);
      const tranId = buildSslcommerzTranId("rider_top_up", id);
      const back = (outcome: "success" | "failed" | "cancelled") =>
        buildGatewayReturnUrl({
          bridgePath: SSLCOMMERZ_RETURN_PATH,
          successUrl: returnUrl(id, "paid"),
          failureUrl: returnUrl(id, "cancelled"),
          outcome,
        });
      return {
        reference: tranId,
        open: async () => {
          const session = await createSslcommerzSession({
            creds: getSslcommerzCredentials(resolveSslcommerzCredentials(settings.payment?.sslcommerz)),
            tranId,
            amount,
            currency,
            successUrl: back("success"),
            failUrl: back("failed"),
            cancelUrl: back("cancelled"),
            ipnUrl: `${appBaseUrl()}/api/payments/sslcommerz/ipn`,
            productName: DESCRIPTION,
            productCategory: DESCRIPTION,
            productProfile: "non-physical-goods",
            numOfItem: 1,
            customer: { ...sslcommerzAddress({ fullName: name }, "Rider"), email, phone },
            valueA: tranId,
          });
          return { checkoutUrl: session.gatewayPageUrl };
        },
      };
    }

    case "bkash": {
      const [{ buildBkashInvoiceNumber, createBkashPayment, getBkashCredentials }, { withBkashToken }, { bangladeshMobile }] =
        await Promise.all([import("@/lib/payments/bkash"), import("@/lib/payments/bkash-token"), import("@/lib/sms/phone")]);
      const invoice = buildBkashInvoiceNumber("rider_top_up", id);
      return {
        reference: invoice,
        open: async () => {
          const creds = getBkashCredentials(resolveBkashCredentials(settings.payment?.bkash));
          const payment = await withBkashToken(creds, (token) =>
            createBkashPayment({
              creds,
              token,
              amount,
              payerReference: bangladeshMobile(payer.phone)?.local ?? invoice,
              merchantInvoiceNumber: invoice,
              callbackUrl: bridgedReturnUrl(BKASH_CALLBACK_PATH, id),
            }),
          );
          // bKash takes nothing until this app executes the payment, which
          // reading the top-up does once the rider has approved it.
          return { checkoutUrl: payment.bkashURL, patch: { paymentId: payment.paymentID } };
        },
      };
    }

    case "paymate": {
      const [{ buildPaymateTranId, createPaymateCheckoutSession, getPaymateCredentials }, { paymateWalletPhone }] = await Promise.all([
        import("@/lib/payments/paymate"),
        import("@/lib/payments/paymate-session"),
      ]);
      const tranId = buildPaymateTranId("rider_top_up", id);
      return {
        reference: tranId,
        open: async () => {
          const session = await createPaymateCheckoutSession({
            creds: getPaymateCredentials(resolvePaymateCredentials(settings.payment?.paymate)),
            reference: tranId,
            amount,
            currency,
            returnUrl: bridgedReturnUrl(PAYMATE_RETURN_PATH, id),
            description: DESCRIPTION,
            phone: paymateWalletPhone(payer.phone),
          });
          // PayMate names the payment only in its webhook, which stores it.
          return { checkoutUrl: session.checkoutUrl };
        },
      };
    }
  }
}

/**
 * What to hand out again for a top-up that is still pending, when the gateway
 * can give it again (a retried request that reached the database but not the
 * rider). Null when it cannot.
 */
async function resumeStart(topUp: IRiderTopUp, settings: Settings): Promise<TopUpStartResult | null> {
  if (topUp.status !== RIDER_TOP_UP_STATUS.PENDING) return null;
  const id = String(topUp._id);
  const gateway = topUp.gateway as CheckoutGatewayId;
  if (PHONE_PROMPT_GATEWAYS.has(gateway)) {
    // The prompt went out once; the rider approves it or it lapses.
    return topUp.paymentId ? { id, checkoutUrl: returnUrl(id, "paid"), approveOnPhone: true } : null;
  }
  if (!topUp.reference) return null;
  if (gateway === "stripe") {
    const session = await stripeFor(settings).checkout.sessions.retrieve(topUp.reference);
    return session.status === "open" && session.url ? { id, checkoutUrl: session.url } : null;
  }
  if (gateway === "paypal") {
    return { id, checkoutUrl: paypalApprovalUrl(topUp.reference, resolvePayPalCredentials(settings.payment?.paypal).mode) };
  }
  return null;
}

/**
 * Start a top-up: one pending `RiderTopUp` per request key (a retry gets the
 * same one back), and the gateway's page to pay it on, or a prompt on the
 * rider's phone. `gateway` is the rider's choice among the ones on offer;
 * without one (an app from before the choice) the first is used.
 */
export async function startRiderTopUp(params: {
  riderId: string;
  payer?: TopUpPayer;
  amount: number;
  gateway?: string;
  /** The tap's `Idempotency-Key`, kept for its retries. */
  key: string;
  settings?: Settings;
}): Promise<TopUpStartResult> {
  await connectDB();
  const settings = params.settings ?? (await getSettings());
  const offer = riderTopUpOffer(settings);
  if (!offer) throw new ValidationError("Top-ups are not available right now.");
  const currency = String(settings.general.defaultCurrency || "USD").toUpperCase();
  const amount = assertTopUpAmount(params.amount, offer, currency);

  const key = `rider-topup-start:${params.key}`;
  const existing = await RiderTopUp.findOne({ key }).lean<IRiderTopUp | null>();
  if (existing) {
    if (String(existing.riderId) !== params.riderId) throw new ValidationError("This request key was used for something else.");
    const resumed = await resumeStart(existing, settings);
    if (!resumed) {
      // The page cannot be handed out again: this attempt is closed and the rider starts a new one.
      await failRiderTopUp(existing._id, "The payment page was never opened.");
      throw new ValidationError("This top-up could not be resumed. Start it again.");
    }
    return resumed;
  }

  const available = availableTopUpGateways(settings);
  const gateway = params.gateway ? available.find((id) => id === params.gateway) : available[0];
  if (!gateway) throw new ValidationError({ gateway: ["Choose a way to pay that the store takes top-ups with."] });
  assertPaymentMethodSettles(gateway === "stripe" ? "card" : gateway, currency);
  const id = new Types.ObjectId();
  const idText = String(id);
  const payer = params.payer ?? {};
  const opener = await prepareOpener({ gateway, id: idText, amount, currency, riderId: params.riderId, payer, settings });

  try {
    await RiderTopUp.create({
      _id: id,
      riderId: params.riderId,
      amount,
      currency,
      status: RIDER_TOP_UP_STATUS.PENDING,
      method: RIDER_TOP_UP_METHOD.GATEWAY,
      gateway,
      ...(opener.reference ? { reference: opener.reference } : {}),
      ...(opener.paymentId ? { paymentId: opener.paymentId } : {}),
      key,
      book: "own",
    });
  } catch (error) {
    // Two taps of one request raced: the first one's attempt is the answer.
    if ((error as { code?: unknown })?.code === 11000) {
      const winner = await RiderTopUp.findOne({ key }).lean<IRiderTopUp | null>();
      const resumed = winner ? await resumeStart(winner, settings) : null;
      if (resumed) return resumed;
      throw new ValidationError("This top-up is still starting. Try again in a moment.");
    }
    throw error;
  }

  let opened: Awaited<ReturnType<TopUpOpener["open"]>>;
  try {
    opened = await opener.open();
    if (opened.patch) {
      const stored = await RiderTopUp.updateOne({ _id: id }, { $set: opened.patch });
      // A payment whose ids are not on the top-up could never be read back:
      // failed here, before the rider is sent to pay it.
      if (stored.matchedCount !== 1) throw new Error("The payment's ids could not be stored.");
    }
  } catch (error) {
    console.error(`Failed to start a rider top-up on ${gateway}:`, error);
    await failRiderTopUp(id, error instanceof Error ? error.message.slice(0, 400) : "The gateway refused the payment.");
    if (error instanceof ValidationError) throw error;
    throw new ValidationError(`${CHECKOUT_GATEWAY_LABELS[gateway]} could not start the payment. Try again, or choose another way to pay.`);
  }

  await audit(
    { userId: params.riderId, userRole: "rider" },
    {
      action: "TOP_UP_STARTED",
      resource: "riderTopUp",
      resourceId: idText,
      subjectUserId: params.riderId,
      changes: { summary: `Top-up of ${amount} ${currency} started on ${gateway}.` },
      metadata: { riderId: params.riderId, gateway },
    },
  );
  const approveOnPhone = PHONE_PROMPT_GATEWAYS.has(gateway);
  return {
    id: idText,
    // A prompt has no page: the return page alone, which an older app opens
    // and is sent straight back from.
    checkoutUrl: opened.checkoutUrl ?? returnUrl(idText, "paid"),
    ...(approveOnPhone ? { approveOnPhone } : {}),
  };
}

/**
 * What the gateway says of a payment: settled (for an amount, when the
 * gateway reports one), failed, or not yet. `adopt` is an id a notification
 * named that the top-up did not hold yet, proven against the gateway.
 */
type GatewayReading =
  | { state: "paid"; amount?: number; currency?: string; adopt?: GatewayPatch }
  | { state: "failed"; reason: string; adopt?: GatewayPatch }
  | { state: "pending"; adopt?: GatewayPatch };

/** What a notification brought along; never believed until the gateway agrees. */
interface ReadHint {
  /** The gateway's id for the payment: PayMate's payment id, Pesapal's tracking id, SSLCommerz's val_id. */
  paymentId?: string;
  /** Orange Money's notif token. */
  notifToken?: string;
  /** bKash's webhook: read the payment, never execute it. */
  settleOnly?: boolean;
}

/** Constant-time, and the same length on both sides whatever was presented. */
function tokensMatch(candidate: string, stored: string): boolean {
  const a = createHash("sha256").update(candidate).digest();
  const b = createHash("sha256").update(stored).digest();
  return timingSafeEqual(a, b);
}

async function readGateway(topUp: IRiderTopUp, settings: Settings, hint: ReadHint = {}): Promise<GatewayReading> {
  const gateway = topUp.gateway as CheckoutGatewayId;
  if (!topUp.reference) return { state: "pending" };

  switch (gateway) {
    case "stripe": {
      const session = await stripeFor(settings).checkout.sessions.retrieve(topUp.reference);
      return readStripeSession(session);
    }

    case "paypal": {
      const creds = resolvePayPalCredentials(settings.payment?.paypal);
      const { captureOrReadPayPalOrder } = await import("@/lib/payments/paypal");
      let capture;
      try {
        capture = await captureOrReadPayPalOrder({
          creds: { clientId: creds.clientId ?? "", clientSecret: creds.clientSecret ?? "", mode: creds.mode },
          orderId: topUp.reference,
        });
      } catch {
        // Not approved yet (or PayPal did not answer): the rider's app asks again.
        return { state: "pending" };
      }
      const first = capture.raw?.purchase_units?.[0]?.payments?.captures?.[0];
      if (first?.status === "COMPLETED" && first.amount?.value && first.amount.currency_code) {
        return { state: "paid", amount: Number(first.amount.value), currency: first.amount.currency_code.toUpperCase() };
      }
      if (first?.status === "DECLINED" || first?.status === "FAILED") return { state: "failed", reason: `PayPal ${first.status}` };
      return { state: "pending" };
    }

    case "paystack": {
      const { verifyPaystackTransaction, fromPaystackAmountSubunits } = await import("@/lib/payments/paystack");
      const paystack = resolvePaystackCredentials(settings.payment?.paystack);
      let transaction;
      try {
        transaction = await verifyPaystackTransaction({
          creds: { secretKey: paystack.secretKey ?? "", publicKey: paystack.publicKey },
          reference: topUp.reference,
        });
      } catch {
        return { state: "pending" };
      }
      if (transaction.status === "success") {
        return {
          state: "paid",
          amount: fromPaystackAmountSubunits(transaction.amount, transaction.currency),
          currency: String(transaction.currency).toUpperCase(),
        };
      }
      if (transaction.status === "failed" || transaction.status === "reversed") {
        return { state: "failed", reason: transaction.gateway_response || `Paystack ${transaction.status}` };
      }
      return { state: "pending" };
    }

    case "razorpay": {
      if (!topUp.paymentId) return { state: "pending" };
      const { fetchRazorpayPaymentLink, fromRazorpayAmountSubunits, getRazorpayCredentials } = await import("@/lib/payments/razorpay");
      const link = await fetchRazorpayPaymentLink({
        creds: getRazorpayCredentials(resolveRazorpayCredentials(settings.payment?.razorpay)),
        id: topUp.paymentId,
      });
      if (link.reference_id && link.reference_id !== topUp.reference) {
        throw new ValidationError("Razorpay payment link does not match this top-up");
      }
      if (link.status === "paid" && link.currency) {
        return {
          state: "paid",
          amount: fromRazorpayAmountSubunits(Number(link.amount_paid ?? 0), link.currency),
          currency: link.currency.toUpperCase(),
        };
      }
      if (link.status === "expired" || link.status === "cancelled") return { state: "failed", reason: `Razorpay link ${link.status}` };
      return { state: "pending" };
    }

    case "pesapal": {
      // The IPN can name the tracking id before the top-up holds it; it is
      // taken only once Pesapal's own merchant reference says it is ours.
      const trackingId = topUp.paymentId || hint.paymentId;
      if (!trackingId) return { state: "pending" };
      const { getPesapalCredentials, getPesapalTransactionState, getPesapalTransactionStatus } = await import("@/lib/payments/pesapal");
      const transaction = await getPesapalTransactionStatus({
        creds: getPesapalCredentials(resolvePesapalCredentials(settings.payment?.pesapal)),
        orderTrackingId: trackingId,
      });
      if (transaction.merchant_reference !== topUp.reference) {
        throw new ValidationError("Pesapal transaction does not match this top-up");
      }
      const adopt = topUp.paymentId ? undefined : { paymentId: trackingId };
      const state = getPesapalTransactionState(transaction);
      if (state === "completed") return { state: "paid", amount: transaction.amount, currency: transaction.currency?.toUpperCase(), adopt };
      // Reversed before it was ever credited: the money never stayed with us.
      if (state === "failed" || state === "invalid" || state === "reversed") {
        return { state: "failed", reason: `Pesapal ${transaction.payment_status_description || state}`, adopt };
      }
      return { state: "pending", adopt };
    }

    case "iotec": {
      const { getIotecCredentials, getIotecTransactionState, getIotecTransactionStatusByExternalId } = await import("@/lib/payments/iotec");
      const transaction = await getIotecTransactionStatusByExternalId({
        creds: getIotecCredentials(resolveIotecCredentials(settings.payment?.iotec)),
        externalId: topUp.reference,
      });
      const state = getIotecTransactionState(transaction);
      if (state === "completed") {
        return {
          state: "paid",
          ...(typeof transaction.amount === "number" ? { amount: transaction.amount } : {}),
          ...(transaction.currency ? { currency: transaction.currency.toUpperCase() } : {}),
        };
      }
      if (state === "failed" || state === "invalid") return { state: "failed", reason: transaction.statusMessage || `ioTec ${state}` };
      return { state: "pending" };
    }

    case "orange_money": {
      // Unknown is not unpaid: without the pay token nothing can be asked.
      if (!topUp.payToken) throw new Error(`Rider top-up ${String(topUp._id)} has no Orange Money pay token.`);
      if (hint.notifToken !== undefined && (!topUp.notifToken || !tokensMatch(hint.notifToken, topUp.notifToken))) {
        console.error(`Orange Money notification for rider top-up ${String(topUp._id)} carried an invalid notif token`);
        return { state: "pending" };
      }
      const { getOrangeMoneyCredentials, getOrangeMoneyTransactionState, getOrangeMoneyTransactionStatus } = await import(
        "@/lib/payments/orange-money"
      );
      const transaction = await getOrangeMoneyTransactionStatus({
        creds: getOrangeMoneyCredentials(resolveOrangeMoneyCredentials(settings.payment?.orange_money)),
        orderId: topUp.reference,
        amount: topUp.amount,
        payToken: topUp.payToken,
      });
      const state = getOrangeMoneyTransactionState(transaction);
      // No amount: the status call carries ours, so SUCCESS answers for it
      // (and in sandbox Orange settles the placeholder "OUV").
      if (state === "completed") return { state: "paid" };
      if (state === "failed" || state === "invalid") return { state: "failed", reason: `Orange Money ${transaction.status || state}` };
      return { state: "pending" };
    }

    case "mtn_momo": {
      if (!topUp.paymentId) throw new Error(`Rider top-up ${String(topUp._id)} has no MTN MoMo reference id.`);
      const { MtnMomoApiError, getMtnMomoCredentials, getMtnMomoFailureReason, getMtnMomoRequestToPayStatus, getMtnMomoTransactionState } =
        await import("@/lib/payments/mtn-momo");
      const creds = getMtnMomoCredentials(resolveMtnMomoCredentials(settings.payment?.mtn_momo));
      let transaction;
      try {
        transaction = await getMtnMomoRequestToPayStatus({ creds, referenceId: topUp.paymentId });
      } catch (error) {
        // Briefly 404 right after the request while MTN registers it.
        if (error instanceof MtnMomoApiError && error.httpStatus === 404) return { state: "pending" };
        throw error;
      }
      const state = getMtnMomoTransactionState(transaction);
      if (state === "completed") {
        // Sandbox settles EUR whatever was asked: the amount is checked live only.
        return creds.mode === "live"
          ? { state: "paid", amount: Number(transaction.amount), currency: String(transaction.currency || "").toUpperCase() }
          : { state: "paid" };
      }
      if (state === "failed") return { state: "failed", reason: `MTN MoMo ${getMtnMomoFailureReason(transaction) || "FAILED"}` };
      return { state: "pending" };
    }

    case "sslcommerz": {
      const [{ getSslcommerzCredentials }, { readSslcommerzPayment }] = await Promise.all([
        import("@/lib/payments/sslcommerz"),
        import("@/lib/payments/sslcommerz-verify"),
      ]);
      const reading = await readSslcommerzPayment({
        creds: getSslcommerzCredentials(resolveSslcommerzCredentials(settings.payment?.sslcommerz)),
        tranId: topUp.reference,
        valId: hint.paymentId,
      });
      if (reading.state === "paid" && reading.transaction) {
        // The session's own currency and amount, never SSLCommerz's BDT conversion.
        const transaction = reading.transaction;
        return {
          state: "paid",
          amount: Number(transaction.currency_amount ?? transaction.amount),
          currency: String(transaction.currency_type || transaction.currency || "").toUpperCase(),
        };
      }
      if (reading.state === "failed") return { state: "failed", reason: `SSLCommerz ${reading.status}` };
      return { state: "pending" };
    }

    case "bkash": {
      if (!topUp.paymentId) throw new Error(`Rider top-up ${String(topUp._id)} has no bKash payment id.`);
      const paymentID = topUp.paymentId;
      const [{ bkashPaymentState, getBkashCredentials, queryBkashPayment }, { withBkashToken }, { executeOrReadBkashPayment }] =
        await Promise.all([import("@/lib/payments/bkash"), import("@/lib/payments/bkash-token"), import("@/lib/payments/bkash-orders")]);
      const creds = getBkashCredentials(resolveBkashCredentials(settings.payment?.bkash));
      // Executed (once) only while the top-up can still take the money and
      // the rider is the one asking; the webhook reads.
      const payment =
        !hint.settleOnly && topUp.status === RIDER_TOP_UP_STATUS.PENDING
          ? await executeOrReadBkashPayment({ creds, paymentID, expected: { invoice: topUp.reference, amount: topUp.amount } })
          : await withBkashToken(creds, (token) => queryBkashPayment({ creds, token, paymentID }));
      const state = bkashPaymentState(payment);
      if (state === "completed") {
        if (payment.merchantInvoiceNumber && payment.merchantInvoiceNumber !== topUp.reference) {
          throw new ValidationError("bKash invoice number does not match this top-up");
        }
        return { state: "paid", amount: Number(payment.amount), currency: String(payment.currency || "BDT").toUpperCase() };
      }
      if (state === "failed") return { state: "failed", reason: `bKash ${payment.transactionStatus || "failed"}` };
      return { state: "pending" };
    }

    case "paymate": {
      // Only the webhook names the payment. A newer one under the same
      // reference (a second try on the same page) replaces the one held.
      const paymentId = hint.paymentId || topUp.paymentId;
      if (!paymentId) return { state: "pending" };
      const [{ getPaymateCredentials }, { readPaymatePayment }] = await Promise.all([
        import("@/lib/payments/paymate"),
        import("@/lib/payments/paymate-verify"),
      ]);
      const reading = await readPaymatePayment({
        creds: getPaymateCredentials(resolvePaymateCredentials(settings.payment?.paymate)),
        paymentId,
        tranId: topUp.reference,
      });
      const adopt = paymentId !== topUp.paymentId ? { paymentId } : undefined;
      if (reading.state === "paid") {
        return {
          state: "paid",
          amount: Number(reading.payment.amount_minor) / 100,
          currency: String(reading.payment.currency || "").toUpperCase(),
          adopt,
        };
      }
      if (reading.state === "failed") return { state: "failed", reason: `PayMate ${reading.status}`, adopt };
      return { state: "pending", adopt };
    }
  }
  return { state: "pending" };
}

function readStripeSession(session: Stripe.Checkout.Session): GatewayReading {
  if (session.payment_status === "paid") {
    return {
      state: "paid",
      amount: fromStripeAmount(Number(session.amount_total ?? 0), String(session.currency ?? "")),
      currency: String(session.currency ?? "").toUpperCase(),
    };
  }
  if (session.status === "expired") return { state: "failed", reason: "The payment page expired." };
  return { state: "pending" };
}

/**
 * Credit a top-up the gateway says is paid, once the gateway's own amount and
 * currency match what was asked: a short or foreign payment is failed, never
 * credited, and left for a person to look at. A gateway that answers for the
 * amount we asked it about (Orange Money, MTN's sandbox) reports none.
 */
async function settle(read: IRiderTopUp, reading: GatewayReading): Promise<IRiderTopUp> {
  const topUp = reading.adopt ? { ...read, ...reading.adopt } : read;
  if (reading.adopt) await RiderTopUp.updateOne({ _id: topUp._id }, { $set: reading.adopt });
  if (reading.state === "pending") return topUp;
  if (reading.state === "failed") {
    await failRiderTopUp(topUp._id, reading.reason);
    return (await RiderTopUp.findById(topUp._id).lean<IRiderTopUp>()) ?? topUp;
  }
  const wrongCurrency = reading.currency !== undefined && reading.currency !== topUp.currency;
  const wrongAmount = reading.amount !== undefined && !(Math.abs(reading.amount - topUp.amount) <= 0.005);
  if (wrongCurrency || wrongAmount) {
    console.error(
      `Rider top-up ${String(topUp._id)} was paid ${reading.amount} ${reading.currency}, not the ${topUp.amount} ${topUp.currency} asked.`,
    );
    await failRiderTopUp(topUp._id, `The gateway took ${reading.amount} ${reading.currency}, not ${topUp.amount} ${topUp.currency}.`);
    return (await RiderTopUp.findById(topUp._id).lean<IRiderTopUp>()) ?? topUp;
  }
  return (await creditRiderTopUp(topUp._id, { actorId: "system" })).topUp;
}

/**
 * `GET /wallet/top-ups/{id}`: where a top-up stands. A pending one is asked
 * about at the gateway by its reference and credited the moment it is paid.
 */
export async function readRiderTopUp(params: { id: string; riderId: string; settings?: Settings }): Promise<IRiderTopUp | null> {
  if (!Types.ObjectId.isValid(params.id)) return null;
  await connectDB();
  const topUp = await RiderTopUp.findOne({ _id: params.id, riderId: params.riderId }).lean<IRiderTopUp | null>();
  if (!topUp || !isOpen(topUp) || topUp.method !== RIDER_TOP_UP_METHOD.GATEWAY) return topUp;
  const settings = params.settings ?? (await getSettings());
  try {
    return await settle(topUp, await readGateway(topUp, settings));
  } catch (error) {
    // The gateway did not answer: the rider still sees the top-up pending and asks again.
    console.error(`Failed to verify rider top-up ${String(topUp._id)}:`, error);
    return topUp;
  }
}

/**
 * A gateway's notification for a top-up: found by the reference it names
 * (ours, or Stripe's session) and read back from the gateway — never trusted
 * from the notification — then credited once, however the verify call raced
 * it. `handled: false` is a reference no top-up holds.
 *
 * Throws when the gateway cannot be asked, so a route whose gateway retries
 * can answer 5xx.
 */
export async function settleRiderTopUpFromGateway(params: {
  gateway: CheckoutGatewayId;
  reference: string;
  settings?: Settings;
} & ReadHint): Promise<{ handled: boolean; topUp?: IRiderTopUp }> {
  await connectDB();
  const topUp = await RiderTopUp.findOne({ gateway: params.gateway, reference: params.reference }).lean<IRiderTopUp | null>();
  if (!topUp) return { handled: false };
  if (!isOpen(topUp)) return { handled: true, topUp };
  const settings = params.settings ?? (await getSettings());
  const hint: ReadHint = { paymentId: params.paymentId, notifToken: params.notifToken, settleOnly: params.settleOnly };
  return { handled: true, topUp: await settle(topUp, await readGateway(topUp, settings, hint)) };
}

/** Pending, or failed with the gateway still free to say it was paid after all. */
function isOpen(topUp: IRiderTopUp): boolean {
  return topUp.status === RIDER_TOP_UP_STATUS.PENDING || topUp.status === RIDER_TOP_UP_STATUS.FAILED;
}
