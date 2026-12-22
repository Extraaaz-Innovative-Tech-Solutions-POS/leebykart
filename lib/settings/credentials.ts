/**
 * Two-Source Credential Resolution
 *
 * Integration credentials (payments, OAuth, SMTP, SMS, storage, analytics) can be
 * supplied from two sources: the admin Settings page (persisted in the DB) and
 * the `.env` file. This module owns the single, consistent merge rule:
 *
 *   DB value wins; the matching env var is the per-field fallback.
 *
 * An empty / whitespace-only value counts as "unset" and falls through to env.
 * The DB value is returned verbatim when present (never trimmed/mutated) so
 * stored secrets are not altered.
 */

import { normalizeMetaPixelId } from "@/lib/analytics/pixel-id";
import type {
  IStripeSettings,
  IPayPalSettings,
  IRazorpaySettings,
  IPaystackSettings,
  IPesapalSettings,
  IIotecSettings,
  IOrangeMoneySettings,
  IMtnMomoSettings,
  ISslcommerzSettings,
  IPaymateSettings,
  IBkashSettings,
  ISecuritySettings,
  IStorageSettings,
  IR2StorageCredentials,
  IS3StorageCredentials,
  IMinioStorageCredentials,
  IDigitalOceanStorageCredentials,
  IAnalyticsSettings,
  IShippoCarrierSettings,
  IShiprocketCarrierSettings,
  ISteadfastCarrierSettings,
  ISmsSettings,
  ISettings,
} from "@/models/settings.model";
import type { PayPalMode } from "@/lib/payments/paypal";
import { paymatePaymentLinkCode } from "@/lib/payments/paymate-return";
import type { CarrierMode } from "@/lib/shipping/carrier-config";
import {
  AI_PROVIDERS,
  OLLAMA_BASE_URL_ENV,
  mapKeyedProviders,
  type AIKeyedProviderId,
  type AIProviderId,
} from "@/lib/ai/providers";

/**
 * Env var names, declared once so the resolvers and `getCredentialEnvSources`
 * stay in sync.
 */
const ENV = {
  stripeSecretKey: ["STRIPE_SECRET_KEY"],
  stripePublishableKey: ["NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"],
  stripeWebhookSecret: ["STRIPE_WEBHOOK_SECRET"],

  paypalClientId: ["PAYPAL_CLIENT_ID"],
  paypalClientSecret: ["PAYPAL_CLIENT_SECRET"],
  paypalWebhookId: ["PAYPAL_WEBHOOK_ID"],

  razorpayKeyId: ["RAZORPAY_KEY_ID", "NEXT_PUBLIC_RAZORPAY_KEY_ID"],
  razorpayKeySecret: ["RAZORPAY_KEY_SECRET"],
  razorpayWebhookSecret: ["RAZORPAY_WEBHOOK_SECRET"],

  paystackSecretKey: ["PAYSTACK_SECRET_KEY"],
  paystackPublicKey: ["PAYSTACK_PUBLIC_KEY", "NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY"],

  pesapalConsumerKey: ["PESAPAL_CONSUMER_KEY"],
  pesapalConsumerSecret: ["PESAPAL_CONSUMER_SECRET"],
  pesapalMode: ["PESAPAL_MODE"],
  pesapalIpnId: ["PESAPAL_IPN_ID"],

  iotecClientId: ["IOTEC_CLIENT_ID"],
  iotecClientSecret: ["IOTEC_CLIENT_SECRET"],
  iotecWalletId: ["IOTEC_WALLET_ID"],
  iotecMode: ["IOTEC_MODE"],

  orangeMoneyClientId: ["ORANGE_MONEY_CLIENT_ID"],
  orangeMoneyClientSecret: ["ORANGE_MONEY_CLIENT_SECRET"],
  orangeMoneyMerchantKey: ["ORANGE_MONEY_MERCHANT_KEY"],
  orangeMoneyCountry: ["ORANGE_MONEY_COUNTRY"],
  orangeMoneyMode: ["ORANGE_MONEY_MODE"],

  mtnMomoSubscriptionKey: ["MTN_MOMO_SUBSCRIPTION_KEY"],
  mtnMomoApiUser: ["MTN_MOMO_API_USER"],
  mtnMomoApiKey: ["MTN_MOMO_API_KEY"],
  mtnMomoTargetEnvironment: ["MTN_MOMO_TARGET_ENVIRONMENT"],
  mtnMomoCallbackHost: ["MTN_MOMO_CALLBACK_HOST"],
  mtnMomoMode: ["MTN_MOMO_MODE"],

  sslcommerzStoreId: ["SSLCOMMERZ_STORE_ID"],
  sslcommerzStorePassword: ["SSLCOMMERZ_STORE_PASSWORD"],
  sslcommerzMode: ["SSLCOMMERZ_MODE"],

  paymateApiKey: ["PAYMATE_API_KEY"],
  paymateWebhookSecret: ["PAYMATE_WEBHOOK_SECRET"],
  paymateMode: ["PAYMATE_MODE"],
  paymatePaymentLinkCode: ["PAYMATE_PAYMENT_LINK_CODE"],

  bkashUsername: ["BKASH_USERNAME"],
  bkashPassword: ["BKASH_PASSWORD"],
  bkashAppKey: ["BKASH_APP_KEY"],
  bkashAppSecret: ["BKASH_APP_SECRET"],
  bkashMode: ["BKASH_MODE"],

  googleClientId: ["GOOGLE_CLIENT_ID"],
  googleClientSecret: ["GOOGLE_CLIENT_SECRET"],
  facebookAppId: ["FACEBOOK_APP_ID"],
  facebookAppSecret: ["FACEBOOK_APP_SECRET"],

  smtpHost: ["SMTP_HOST"],
  smtpPort: ["SMTP_PORT"],
  smtpUser: ["SMTP_USER"],
  smtpPass: ["SMTP_PASS"],
  smtpFrom: ["SMTP_FROM"],

  twilioAccountSid: ["TWILIO_ACCOUNT_SID"],
  twilioAuthToken: ["TWILIO_AUTH_TOKEN"],
  twilioMessagingServiceSid: ["TWILIO_MESSAGING_SERVICE_SID"],
  twilioFromNumber: ["TWILIO_FROM_NUMBER"],

  mimsmsUserName: ["SMS_MIMSMS_USERNAME"],
  mimsmsApiKey: ["SMS_MIMSMS_API_KEY"],
  mimsmsSenderName: ["SMS_MIMSMS_SENDER_ID"],
  mimsmsBaseUrl: ["SMS_MIMSMS_BASE_URL"],

  storageAccessKeyId: ["STORAGE_ACCESS_KEY_ID"],
  storageSecretAccessKey: ["STORAGE_SECRET_ACCESS_KEY"],
  storageAccountId: ["STORAGE_ACCOUNT_ID"],
  storageEndpoint: ["STORAGE_ENDPOINT"],
  storageRegion: ["STORAGE_REGION"],
  storageBucket: ["STORAGE_BUCKET"],
  storagePrivateBucket: ["STORAGE_PRIVATE_BUCKET"],
  storagePublicUrl: ["STORAGE_PUBLIC_URL", "CLOUDFLARE_R2_PUBLIC_URL"],

  gaId: ["NEXT_PUBLIC_GA_ID"],
  gtmId: ["NEXT_PUBLIC_GTM_ID"],
  facebookPixelId: ["NEXT_PUBLIC_FACEBOOK_PIXEL_ID"],
  tiktokPixelId: ["NEXT_PUBLIC_TIKTOK_PIXEL_ID"],
  plausibleApiKey: ["PLAUSIBLE_API_KEY"],

  openaiApiKey: ["OPENAI_API_KEY"],

  expoAccessToken: ["EXPO_ACCESS_TOKEN"],

  shippoTestToken: ["SHIPPO_TEST_TOKEN"],
  shippoLiveToken: ["SHIPPO_LIVE_TOKEN"],
  shippoMode: ["SHIPPO_MODE"],
  shippoWebhookSecret: ["SHIPPO_WEBHOOK_SECRET"],

  shiprocketEmail: ["SHIPROCKET_EMAIL"],
  shiprocketPassword: ["SHIPROCKET_PASSWORD"],
  shiprocketPickupLocation: ["SHIPROCKET_PICKUP_LOCATION"],
  shiprocketWebhookToken: ["SHIPROCKET_WEBHOOK_TOKEN"],

  steadfastApiKey: ["STEADFAST_API_KEY"],
  steadfastSecretKey: ["STEADFAST_SECRET_KEY"],
  steadfastWebhookToken: ["STEADFAST_WEBHOOK_TOKEN"],
} as const;

/** Each non-OpenAI AI provider's env var, from the registry (lib/ai/providers.ts). */
const AI_PROVIDER_ENV = mapKeyedProviders<readonly string[]>((id) => [
  AI_PROVIDERS[id].envKey,
]);

function envValue(keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const v = process.env[key];
    if (typeof v === "string" && v.trim() !== "") return v;
  }
  return undefined;
}

/** DB value wins (returned verbatim); first non-empty env var is the fallback. */
function pick(
  dbValue: string | undefined | null,
  envKeys: readonly string[],
): string | undefined {
  if (typeof dbValue === "string" && dbValue.trim() !== "") return dbValue;
  return envValue(envKeys);
}

/** True when at least one of the given env vars holds a non-empty value. */
function envSet(keys: readonly string[]): boolean {
  return envValue(keys) !== undefined;
}

/**
 * Build a non-reversible "preview" of a saved secret for the admin UI so an
 * operator can confirm the right value is stored without exposing it. Keeps the
 * first 3 and last 2 characters around a fixed-width `xxxx` mask — fixed so the
 * hint reveals nothing about the secret's length.
 *
 * Short values are fully masked (no revealing characters) to avoid leaking a
 * meaningful fraction of a small secret: anything with 5 or fewer characters
 * becomes the bare mask. Returns `undefined` for empty/whitespace-only input.
 *
 * Examples:
 *   "TDpigBOOhs+zAI8cwH2FI82jJGyD8xev" -> "TDpxxxxev"
 *   "abcd"                             -> "xxxx"
 */
export function maskSecretHint(value: string | undefined | null): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;

  const VISIBLE_START = 3;
  const VISIBLE_END = 2;
  const MASK = "xxxx";
  if (trimmed.length <= VISIBLE_START + VISIBLE_END) {
    return MASK;
  }
  const start = trimmed.slice(0, VISIBLE_START);
  const end = trimmed.slice(-VISIBLE_END);
  return `${start}${MASK}${end}`;
}

// ============================================
// Payment
// ============================================

interface ResolvedStripeCredentials {
  secretKey?: string;
  publishableKey?: string;
  webhookSecret?: string;
}

export function resolveStripeCredentials(
  stripe?: Partial<IStripeSettings> | null,
): ResolvedStripeCredentials {
  return {
    secretKey: pick(stripe?.secretKey, ENV.stripeSecretKey),
    publishableKey: pick(stripe?.publishableKey, ENV.stripePublishableKey),
    webhookSecret: pick(stripe?.webhookSecret, ENV.stripeWebhookSecret),
  };
}

interface ResolvedPayPalCredentials {
  clientId?: string;
  clientSecret?: string;
  mode: PayPalMode;
  webhookId?: string;
}

export function resolvePayPalCredentials(
  paypal?: Partial<IPayPalSettings> | null,
): ResolvedPayPalCredentials {
  return {
    clientId: pick(paypal?.clientId, ENV.paypalClientId),
    clientSecret: pick(paypal?.clientSecret, ENV.paypalClientSecret),
    mode: (paypal?.mode || "sandbox") as PayPalMode,
    webhookId: pick(paypal?.webhookId, ENV.paypalWebhookId),
  };
}

interface ResolvedRazorpayCredentials {
  keyId?: string;
  keySecret?: string;
  webhookSecret?: string;
}

export function resolveRazorpayCredentials(
  razorpay?: Partial<IRazorpaySettings> | null,
): ResolvedRazorpayCredentials {
  return {
    keyId: pick(razorpay?.keyId, ENV.razorpayKeyId),
    keySecret: pick(razorpay?.keySecret, ENV.razorpayKeySecret),
    webhookSecret: pick(razorpay?.webhookSecret, ENV.razorpayWebhookSecret),
  };
}

interface ResolvedPaystackCredentials {
  secretKey?: string;
  publicKey?: string;
}

export function resolvePaystackCredentials(
  paystack?: Partial<IPaystackSettings> | null,
): ResolvedPaystackCredentials {
  return {
    secretKey: pick(paystack?.secretKey, ENV.paystackSecretKey),
    publicKey: pick(paystack?.publicKey, ENV.paystackPublicKey),
  };
}

interface ResolvedPesapalCredentials {
  consumerKey?: string;
  consumerSecret?: string;
  mode: "sandbox" | "live";
  ipnId?: string;
}

export function resolvePesapalCredentials(
  pesapal?: Partial<IPesapalSettings> | null,
): ResolvedPesapalCredentials {
  const configuredMode = pick(pesapal?.mode, ENV.pesapalMode);
  return {
    consumerKey: pick(pesapal?.consumerKey, ENV.pesapalConsumerKey),
    consumerSecret: pick(
      pesapal?.consumerSecret,
      ENV.pesapalConsumerSecret,
    ),
    mode: configuredMode === "live" ? "live" : "sandbox",
    ipnId: pick(pesapal?.ipnId, ENV.pesapalIpnId),
  };
}

interface ResolvedIotecCredentials {
  clientId?: string;
  clientSecret?: string;
  walletId?: string;
  mode: "sandbox" | "live";
}

export function resolveIotecCredentials(
  iotec?: Partial<IIotecSettings> | null,
): ResolvedIotecCredentials {
  const configuredMode = pick(iotec?.mode, ENV.iotecMode);
  return {
    clientId: pick(iotec?.clientId, ENV.iotecClientId),
    clientSecret: pick(iotec?.clientSecret, ENV.iotecClientSecret),
    walletId: pick(iotec?.walletId, ENV.iotecWalletId),
    mode: configuredMode === "live" ? "live" : "sandbox",
  };
}

interface ResolvedOrangeMoneyCredentials {
  clientId?: string;
  clientSecret?: string;
  merchantKey?: string;
  country?: string;
  mode: "sandbox" | "live";
}

export function resolveOrangeMoneyCredentials(
  orangeMoney?: Partial<IOrangeMoneySettings> | null,
): ResolvedOrangeMoneyCredentials {
  const configuredMode = pick(orangeMoney?.mode, ENV.orangeMoneyMode);
  return {
    clientId: pick(orangeMoney?.clientId, ENV.orangeMoneyClientId),
    clientSecret: pick(orangeMoney?.clientSecret, ENV.orangeMoneyClientSecret),
    merchantKey: pick(orangeMoney?.merchantKey, ENV.orangeMoneyMerchantKey),
    country: pick(orangeMoney?.country, ENV.orangeMoneyCountry),
    mode: configuredMode === "live" ? "live" : "sandbox",
  };
}

interface ResolvedMtnMomoCredentials {
  subscriptionKey?: string;
  apiUser?: string;
  apiKey?: string;
  targetEnvironment?: string;
  callbackHost?: string;
  mode: "sandbox" | "live";
}

export function resolveMtnMomoCredentials(
  mtnMomo?: Partial<IMtnMomoSettings> | null,
): ResolvedMtnMomoCredentials {
  const configuredMode = pick(mtnMomo?.mode, ENV.mtnMomoMode);
  return {
    subscriptionKey: pick(mtnMomo?.subscriptionKey, ENV.mtnMomoSubscriptionKey),
    apiUser: pick(mtnMomo?.apiUser, ENV.mtnMomoApiUser),
    apiKey: pick(mtnMomo?.apiKey, ENV.mtnMomoApiKey),
    targetEnvironment: pick(
      mtnMomo?.targetEnvironment,
      ENV.mtnMomoTargetEnvironment,
    ),
    callbackHost: pick(mtnMomo?.callbackHost, ENV.mtnMomoCallbackHost),
    mode: configuredMode === "live" ? "live" : "sandbox",
  };
}

interface ResolvedSslcommerzCredentials {
  storeId?: string;
  storePassword?: string;
  mode: "sandbox" | "live";
}

export function resolveSslcommerzCredentials(
  sslcommerz?: Partial<ISslcommerzSettings> | null,
): ResolvedSslcommerzCredentials {
  const configuredMode = pick(sslcommerz?.mode, ENV.sslcommerzMode);
  return {
    storeId: pick(sslcommerz?.storeId, ENV.sslcommerzStoreId),
    storePassword: pick(
      sslcommerz?.storePassword,
      ENV.sslcommerzStorePassword,
    ),
    mode: configuredMode === "live" ? "live" : "sandbox",
  };
}

interface ResolvedPaymateCredentials {
  apiKey?: string;
  webhookSecret?: string;
  mode: "sandbox" | "live";
  /** Optional: a payment link, checked by the connection test only. */
  paymentLinkCode?: string;
}

export function resolvePaymateCredentials(
  paymate?: Partial<IPaymateSettings> | null,
): ResolvedPaymateCredentials {
  const configuredMode = pick(paymate?.mode, ENV.paymateMode);
  return {
    apiKey: pick(paymate?.apiKey, ENV.paymateApiKey),
    webhookSecret: pick(paymate?.webhookSecret, ENV.paymateWebhookSecret),
    // Live unless sandbox is asked for by name — see `PaymateMode`.
    mode: configuredMode === "sandbox" ? "sandbox" : "live",
    paymentLinkCode:
      paymatePaymentLinkCode(pick(paymate?.paymentLinkCode, ENV.paymatePaymentLinkCode)) ||
      undefined,
  };
}

interface ResolvedBkashCredentials {
  username?: string;
  password?: string;
  appKey?: string;
  appSecret?: string;
  mode: "sandbox" | "live";
}

export function resolveBkashCredentials(
  bkash?: Partial<IBkashSettings> | null,
): ResolvedBkashCredentials {
  const configuredMode = pick(bkash?.mode, ENV.bkashMode);
  return {
    username: pick(bkash?.username, ENV.bkashUsername),
    password: pick(bkash?.password, ENV.bkashPassword),
    appKey: pick(bkash?.appKey, ENV.bkashAppKey),
    appSecret: pick(bkash?.appSecret, ENV.bkashAppSecret),
    mode: configuredMode === "live" ? "live" : "sandbox",
  };
}

// ============================================
// OAuth / Social login
// ============================================

// ============================================
// Shipping carriers
// ============================================

interface ResolvedShippoCredentials {
  /** The token for the selected mode — the only one a call should ever use. */
  token?: string;
  mode: CarrierMode;
  webhookSecret?: string;
}

/**
 * Shippo has no mode field of its own: a test token and a live token are
 * different strings against the same endpoints. Resolving the pair down to one
 * token here is what stops a caller from reaching for the wrong one and
 * quietly buying a real label from a staging box.
 */
export function resolveShippoCredentials(
  shippo?: Partial<IShippoCarrierSettings> | null,
): ResolvedShippoCredentials {
  const configuredMode = pick(shippo?.mode, ENV.shippoMode);
  const mode: CarrierMode = configuredMode === "live" ? "live" : "test";
  return {
    token:
      mode === "live"
        ? pick(shippo?.liveToken, ENV.shippoLiveToken)
        : pick(shippo?.testToken, ENV.shippoTestToken),
    mode,
    webhookSecret: pick(shippo?.webhookSecret, ENV.shippoWebhookSecret),
  };
}

interface ResolvedShiprocketCredentials {
  email?: string;
  password?: string;
  pickupLocationName?: string;
  webhookToken?: string;
}

export function resolveShiprocketCredentials(
  shiprocket?: Partial<IShiprocketCarrierSettings> | null,
): ResolvedShiprocketCredentials {
  return {
    email: pick(shiprocket?.email, ENV.shiprocketEmail),
    password: pick(shiprocket?.password, ENV.shiprocketPassword),
    pickupLocationName: pick(
      shiprocket?.pickupLocationName,
      ENV.shiprocketPickupLocation,
    ),
    webhookToken: pick(shiprocket?.webhookToken, ENV.shiprocketWebhookToken),
  };
}

interface ResolvedSteadfastCredentials {
  apiKey?: string;
  secretKey?: string;
  webhookToken?: string;
}

export function resolveSteadfastCredentials(
  steadfast?: Partial<ISteadfastCarrierSettings> | null,
): ResolvedSteadfastCredentials {
  return {
    apiKey: pick(steadfast?.apiKey, ENV.steadfastApiKey),
    secretKey: pick(steadfast?.secretKey, ENV.steadfastSecretKey),
    webhookToken: pick(steadfast?.webhookToken, ENV.steadfastWebhookToken),
  };
}

interface ResolvedOAuthCredentials {
  google: { clientId?: string; clientSecret?: string };
  facebook: { appId?: string; appSecret?: string };
}

export function resolveOAuthCredentials(
  security?: Partial<ISecuritySettings> | null,
): ResolvedOAuthCredentials {
  return {
    google: {
      clientId: pick(security?.googleClientId, ENV.googleClientId),
      clientSecret: pick(security?.googleClientSecret, ENV.googleClientSecret),
    },
    facebook: {
      appId: pick(security?.facebookAppId, ENV.facebookAppId),
      appSecret: pick(security?.facebookAppSecret, ENV.facebookAppSecret),
    },
  };
}

// ============================================
// SMTP / Email
// ============================================

export interface ResolvedSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  auth: { user: string; pass: string };
  tls: { minVersion: "TLSv1.2" };
}

/**
 * Resolve SMTP transport config from DB settings with per-field env fallback.
 * Returns null when no usable user/password can be resolved.
 *
 * Usable when the DB has SMTP enabled, OR env SMTP credentials are present
 * (so an env-only deployment works without touching the Settings page).
 */
export function resolveSmtpConfig(
  settings?: Pick<ISettings, "email"> | null,
): ResolvedSmtpConfig | null {
  const email = settings?.email;
  const dbEnabledSmtp = Boolean(email?.enabled);
  const envHasCreds = envSet(ENV.smtpUser) && envSet(ENV.smtpPass);

  if (!dbEnabledSmtp && !envHasCreds) return null;

  // Switched off in Settings, the server sends with its own login alone. The
  // values saved on the page used to win field by field even then, though the
  // page hides them while off: an old saved password broke the .env login.
  const smtp = dbEnabledSmtp ? email?.smtp : undefined;
  const host = pick(smtp?.host, ENV.smtpHost) || "smtp.gmail.com";
  const portStr =
    pick(smtp?.port ? String(smtp.port) : undefined, ENV.smtpPort) || "587";
  const port = parseInt(portStr, 10) || 587;
  const user = pick(smtp?.user, ENV.smtpUser);
  const pass = pick(smtp?.password, ENV.smtpPass);

  if (!user || !pass) return null;

  return {
    host,
    port,
    secure: port === 465,
    requireTLS: port === 587,
    auth: { user, pass },
    tls: { minVersion: "TLSv1.2" },
  };
}

export function resolveSmtpFromEmail(
  settings?: Pick<ISettings, "email"> | null,
): string | undefined {
  // Off in Settings: the .env login sends, so the .env sender goes with it.
  const fromEmail = settings?.email?.enabled ? settings.email.fromEmail : undefined;
  return pick(fromEmail, ENV.smtpFrom);
}

// ============================================
// SMS (Twilio, MiM SMS)
// ============================================

export interface ResolvedTwilioConfig {
  accountSid: string;
  authToken: string;
  /** Preferred sender: Twilio picks the number from the service's pool. */
  messagingServiceSid?: string;
  /** A Twilio number in E.164, or an alphanumeric sender ID. */
  fromNumber?: string;
}

/**
 * The Twilio credentials as stored, whether or not SMS is switched on — the
 * delivery-receipt webhook still has to verify signatures for messages sent
 * before an admin turned SMS off.
 */
export function resolveTwilioCredentials(
  sms?: Pick<ISmsSettings, "twilio"> | null,
): Partial<ResolvedTwilioConfig> {
  return {
    accountSid: pick(sms?.twilio?.accountSid, ENV.twilioAccountSid)?.trim(),
    authToken: pick(sms?.twilio?.authToken, ENV.twilioAuthToken),
    messagingServiceSid: pick(
      sms?.twilio?.messagingServiceSid,
      ENV.twilioMessagingServiceSid,
    )?.trim(),
    fromNumber: pick(sms?.twilio?.fromNumber, ENV.twilioFromNumber)?.trim(),
  };
}

/**
 * Everything a send needs, or null when SMS cannot go out.
 *
 * Unlike SMTP, `.env` alone never switches SMS on: a text is billed per
 * message, so it goes out only once an admin has turned SMS on in Settings.
 * The environment only supplies credentials.
 */
export function resolveTwilioConfig(
  settings?: Pick<ISettings, "sms"> | null,
): ResolvedTwilioConfig | null {
  if (!settings?.sms?.enabled) return null;
  const { accountSid, authToken, messagingServiceSid, fromNumber } =
    resolveTwilioCredentials(settings.sms);
  if (!accountSid || !authToken) return null;
  if (!messagingServiceSid && !fromNumber) return null;
  return { accountSid, authToken, messagingServiceSid, fromNumber };
}

export interface ResolvedMimSmsConfig {
  /** The email the MiM account signs in with. */
  userName: string;
  apiKey: string;
  /** The approved masking name, or the account's non-masking number. */
  senderName: string;
  /** Another host for MiM's API, from `.env` only; MiM's own when unset. */
  baseUrl?: string;
}

/**
 * Everything a MiM send needs, or null when MiM cannot take a text.
 *
 * Like Twilio, `.env` alone switches nothing on: SMS has to be on in
 * Settings, and so does MiM itself — until then a Bangladeshi number goes
 * through Twilio like any other.
 */
export function resolveMimSmsConfig(
  settings?: Pick<ISettings, "sms"> | null,
): ResolvedMimSmsConfig | null {
  if (!settings?.sms?.enabled || !settings.sms.mimsms?.enabled) return null;
  const mimsms = settings.sms.mimsms;
  const userName = pick(mimsms?.userName, ENV.mimsmsUserName)?.trim();
  const apiKey = pick(mimsms?.apiKey, ENV.mimsmsApiKey);
  const senderName = pick(mimsms?.senderName, ENV.mimsmsSenderName)?.trim();
  if (!userName || !apiKey || !senderName) return null;
  const baseUrl = envValue(ENV.mimsmsBaseUrl)?.trim();
  return { userName, apiKey, senderName, ...(baseUrl ? { baseUrl } : {}) };
}

// ============================================
// Storage
// ============================================

interface ResolvedStorageCredentials {
  accountId?: string;
  endpoint?: string;
  region?: string;
  bucketName?: string;
  privateBucketName?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  publicUrl?: string;
}

/** First non-blank value, so an empty block field falls through to the next source. */
function firstSet(
  ...values: (string | undefined | null)[]
): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return undefined;
}

/**
 * Flatten the active provider's credential block into the shape the storage
 * runtime expects.
 *
 * Three sources, in order: the provider's own block → the deprecated flat
 * fields (pre-v1.5 documents, until `db:migrate storage-credentials` runs) →
 * the `STORAGE_*` env vars. The env fallback stays provider-agnostic on
 * purpose: a `.env` only ever describes one backend.
 *
 * `provider` is accepted separately because `getStorageConfig` normalizes an
 * unrecognized stored value to `cloudflare_r2`, and the block it reads must
 * match the provider it is about to construct.
 */
/**
 * Which credential block belongs to which provider. Legacy "local" keeps no
 * credentials of its own; pointing it at the R2 block is harmless (the local
 * provider ignores them, and `getStorageConfig` drops publicUrl for it) and
 * saves a branch.
 */
export const STORAGE_CREDENTIAL_BLOCKS = {
  cloudflare_r2: "r2",
  s3: "s3",
  minio: "minio",
  digitalocean: "digitalocean",
  local: "r2",
} as const satisfies Record<IStorageSettings["provider"], string>;

export function resolveStorageCredentials(
  storage?: Partial<IStorageSettings> | null,
  provider?: IStorageSettings["provider"],
): ResolvedStorageCredentials {
  const active = provider ?? storage?.provider ?? "cloudflare_r2";
  const block = storage?.[STORAGE_CREDENTIAL_BLOCKS[active] ?? "r2"] as
    | Partial<
        IR2StorageCredentials &
          IS3StorageCredentials &
          IMinioStorageCredentials &
          IDigitalOceanStorageCredentials
      >
    | undefined;

  return {
    accountId: pick(
      firstSet(block?.accountId, storage?.accountId),
      ENV.storageAccountId,
    ),
    endpoint: pick(
      firstSet(block?.endpoint, storage?.endpoint),
      ENV.storageEndpoint,
    ),
    region: pick(firstSet(block?.region, storage?.region), ENV.storageRegion),
    bucketName: pick(
      firstSet(block?.bucketName, storage?.bucketName),
      ENV.storageBucket,
    ),
    // Block-only: the pre-v1.5 flat fields never had one.
    privateBucketName: pick(block?.privateBucketName, ENV.storagePrivateBucket),
    accessKeyId: pick(
      firstSet(block?.accessKeyId, storage?.accessKeyId),
      ENV.storageAccessKeyId,
    ),
    secretAccessKey: pick(
      firstSet(block?.secretAccessKey, storage?.secretAccessKey),
      ENV.storageSecretAccessKey,
    ),
    publicUrl: pick(
      firstSet(block?.publicUrl, storage?.publicUrl),
      ENV.storagePublicUrl,
    ),
  };
}

// ============================================
// Analytics
// ============================================

interface ResolvedAnalyticsConfig {
  googleAnalyticsId?: string;
  googleTagManagerId?: string;
  facebookPixelId?: string;
  tiktokPixelId?: string;
  plausibleApiKey?: string;
}

export function resolveAnalyticsConfig(
  analytics?: Partial<IAnalyticsSettings> | null,
): ResolvedAnalyticsConfig {
  return {
    googleAnalyticsId: pick(analytics?.googleAnalyticsId, ENV.gaId),
    googleTagManagerId: pick(analytics?.googleTagManagerId, ENV.gtmId),
    facebookPixelId: normalizeMetaPixelId(pick(analytics?.facebookPixelId, ENV.facebookPixelId)),
    tiktokPixelId: pick(analytics?.tiktokPixelId, ENV.tiktokPixelId),
    plausibleApiKey: pick(analytics?.plausibleApiKey, ENV.plausibleApiKey),
  };
}

// ============================================
// AI (OpenAI)
// ============================================

interface ResolvedOpenAICredentials {
  apiKey?: string;
}

/**
 * One shared OpenAI credential for every AI feature (authoring/studio and the
 * sales agent). Stored on `settings.aiAuthoring`; `OPENAI_API_KEY` remains the
 * env fallback so existing installs keep working without touching Settings.
 */
export function resolveOpenAICredentials(
  ai?: { apiKey?: string } | null,
): ResolvedOpenAICredentials {
  return {
    apiKey: pick(ai?.apiKey, ENV.openaiApiKey),
  };
}

type AIProviderKeys = {
  apiKey?: string;
  providers?: Partial<Record<AIKeyedProviderId, { apiKey?: string } | null>> | null;
};

/**
 * The text provider's key: OpenAI's is the shared one above; every other
 * provider has its own (`aiAuthoring.providers.<id>.apiKey`, then its env
 * var). Never another provider's key — a Grok request must not carry the
 * OpenAI key to api.x.ai.
 */
export function resolveAIProviderCredentials(
  provider: AIProviderId,
  ai?: AIProviderKeys | null,
): ResolvedOpenAICredentials {
  if (provider === "openai") return resolveOpenAICredentials(ai);
  return {
    apiKey: pick(ai?.providers?.[provider]?.apiKey, AI_PROVIDER_ENV[provider]),
  };
}

// ============================================
// Expo push (mobile app)
// ============================================

/**
 * The access token for Expo's push service, sent as a bearer token when the
 * store's Expo account has push security on. Stored on
 * `settings.mobileApp.shop`; `EXPO_ACCESS_TOKEN` is the env fallback. Absent
 * when neither is set, and pushes then go out without one.
 */
export function resolveExpoAccessToken(
  shop?: { expoAccessToken?: string } | null,
): string | undefined {
  return pick(shop?.expoAccessToken, ENV.expoAccessToken);
}

// ============================================
// Env-source detection (for the admin "Set via environment" indicator)
// ============================================

export interface CredentialEnvSources {
  payment: {
    stripe: {
      publishableKey: boolean;
      secretKey: boolean;
      webhookSecret: boolean;
    };
    paypal: { clientId: boolean; clientSecret: boolean };
    razorpay: { keyId: boolean; keySecret: boolean; webhookSecret: boolean };
    paystack: { publicKey: boolean; secretKey: boolean };
    pesapal: {
      consumerKey: boolean;
      consumerSecret: boolean;
      mode: boolean;
      ipnId: boolean;
    };
    iotec: {
      clientId: boolean;
      clientSecret: boolean;
      walletId: boolean;
      mode: boolean;
    };
    orange_money: {
      clientId: boolean;
      clientSecret: boolean;
      merchantKey: boolean;
      country: boolean;
      mode: boolean;
    };
    mtn_momo: {
      subscriptionKey: boolean;
      apiUser: boolean;
      apiKey: boolean;
      targetEnvironment: boolean;
      callbackHost: boolean;
      mode: boolean;
    };
    sslcommerz: {
      storeId: boolean;
      storePassword: boolean;
      mode: boolean;
    };
    paymate: {
      apiKey: boolean;
      webhookSecret: boolean;
      mode: boolean;
      paymentLinkCode: boolean;
    };
    bkash: {
      username: boolean;
      password: boolean;
      appKey: boolean;
      appSecret: boolean;
      mode: boolean;
    };
  };
  security: {
    googleClientId: boolean;
    googleClientSecret: boolean;
    facebookAppId: boolean;
    facebookAppSecret: boolean;
  };
  email: { host: boolean; user: boolean; password: boolean };
  sms: {
    accountSid: boolean;
    authToken: boolean;
    messagingServiceSid: boolean;
    fromNumber: boolean;
    // Nested, so the Twilio flags above stay where the page reads them.
    mimsms: {
      userName: boolean;
      apiKey: boolean;
      senderName: boolean;
    };
  };
  storage: {
    accountId: boolean;
    endpoint: boolean;
    region: boolean;
    bucketName: boolean;
    privateBucketName: boolean;
    accessKeyId: boolean;
    secretAccessKey: boolean;
    publicUrl: boolean;
  };
  analytics: {
    googleAnalyticsId: boolean;
    googleTagManagerId: boolean;
    facebookPixelId: boolean;
    tiktokPixelId: boolean;
    plausibleApiKey: boolean;
  };
  ai: {
    apiKey: boolean;
    providers: Record<AIKeyedProviderId, { apiKey: boolean }>;
    /** OLLAMA_BASE_URL is set: an empty base URL field still points somewhere. */
    ollamaBaseUrl: boolean;
  };
  mobileApp: {
    expoAccessToken: boolean;
  };
  shipping: {
    shippo: {
      testToken: boolean;
      liveToken: boolean;
      mode: boolean;
      webhookSecret: boolean;
    };
    shiprocket: {
      email: boolean;
      password: boolean;
      pickupLocationName: boolean;
      webhookToken: boolean;
    };
    steadfast: {
      apiKey: boolean;
      secretKey: boolean;
      webhookToken: boolean;
    };
  };
}

/**
 * Reports, per credential field, whether a `.env` fallback value is present.
 * Drives the read-only "Set via environment" hint on the admin Settings page.
 */
export function getCredentialEnvSources(): CredentialEnvSources {
  return {
    payment: {
      stripe: {
        publishableKey: envSet(ENV.stripePublishableKey),
        secretKey: envSet(ENV.stripeSecretKey),
        webhookSecret: envSet(ENV.stripeWebhookSecret),
      },
      paypal: {
        clientId: envSet(ENV.paypalClientId),
        clientSecret: envSet(ENV.paypalClientSecret),
      },
      razorpay: {
        keyId: envSet(ENV.razorpayKeyId),
        keySecret: envSet(ENV.razorpayKeySecret),
        webhookSecret: envSet(ENV.razorpayWebhookSecret),
      },
      paystack: {
        publicKey: envSet(ENV.paystackPublicKey),
        secretKey: envSet(ENV.paystackSecretKey),
      },
      pesapal: {
        consumerKey: envSet(ENV.pesapalConsumerKey),
        consumerSecret: envSet(ENV.pesapalConsumerSecret),
        mode: envSet(ENV.pesapalMode),
        ipnId: envSet(ENV.pesapalIpnId),
      },
      iotec: {
        clientId: envSet(ENV.iotecClientId),
        clientSecret: envSet(ENV.iotecClientSecret),
        walletId: envSet(ENV.iotecWalletId),
        mode: envSet(ENV.iotecMode),
      },
      orange_money: {
        clientId: envSet(ENV.orangeMoneyClientId),
        clientSecret: envSet(ENV.orangeMoneyClientSecret),
        merchantKey: envSet(ENV.orangeMoneyMerchantKey),
        country: envSet(ENV.orangeMoneyCountry),
        mode: envSet(ENV.orangeMoneyMode),
      },
      mtn_momo: {
        subscriptionKey: envSet(ENV.mtnMomoSubscriptionKey),
        apiUser: envSet(ENV.mtnMomoApiUser),
        apiKey: envSet(ENV.mtnMomoApiKey),
        targetEnvironment: envSet(ENV.mtnMomoTargetEnvironment),
        callbackHost: envSet(ENV.mtnMomoCallbackHost),
        mode: envSet(ENV.mtnMomoMode),
      },
      sslcommerz: {
        storeId: envSet(ENV.sslcommerzStoreId),
        storePassword: envSet(ENV.sslcommerzStorePassword),
        mode: envSet(ENV.sslcommerzMode),
      },
      paymate: {
        apiKey: envSet(ENV.paymateApiKey),
        webhookSecret: envSet(ENV.paymateWebhookSecret),
        mode: envSet(ENV.paymateMode),
        paymentLinkCode: envSet(ENV.paymatePaymentLinkCode),
      },
      bkash: {
        username: envSet(ENV.bkashUsername),
        password: envSet(ENV.bkashPassword),
        appKey: envSet(ENV.bkashAppKey),
        appSecret: envSet(ENV.bkashAppSecret),
        mode: envSet(ENV.bkashMode),
      },
    },
    security: {
      googleClientId: envSet(ENV.googleClientId),
      googleClientSecret: envSet(ENV.googleClientSecret),
      facebookAppId: envSet(ENV.facebookAppId),
      facebookAppSecret: envSet(ENV.facebookAppSecret),
    },
    email: {
      host: envSet(ENV.smtpHost),
      user: envSet(ENV.smtpUser),
      password: envSet(ENV.smtpPass),
    },
    sms: {
      accountSid: envSet(ENV.twilioAccountSid),
      authToken: envSet(ENV.twilioAuthToken),
      messagingServiceSid: envSet(ENV.twilioMessagingServiceSid),
      fromNumber: envSet(ENV.twilioFromNumber),
      mimsms: {
        userName: envSet(ENV.mimsmsUserName),
        apiKey: envSet(ENV.mimsmsApiKey),
        senderName: envSet(ENV.mimsmsSenderName),
      },
    },
    storage: {
      accountId: envSet(ENV.storageAccountId),
      endpoint: envSet(ENV.storageEndpoint),
      region: envSet(ENV.storageRegion),
      bucketName: envSet(ENV.storageBucket),
      privateBucketName: envSet(ENV.storagePrivateBucket),
      accessKeyId: envSet(ENV.storageAccessKeyId),
      secretAccessKey: envSet(ENV.storageSecretAccessKey),
      publicUrl: envSet(ENV.storagePublicUrl),
    },
    analytics: {
      googleAnalyticsId: envSet(ENV.gaId),
      googleTagManagerId: envSet(ENV.gtmId),
      facebookPixelId: envSet(ENV.facebookPixelId),
      tiktokPixelId: envSet(ENV.tiktokPixelId),
      plausibleApiKey: envSet(ENV.plausibleApiKey),
    },
    ai: {
      apiKey: envSet(ENV.openaiApiKey),
      providers: mapKeyedProviders((id) => ({
        apiKey: envSet(AI_PROVIDER_ENV[id]),
      })),
      ollamaBaseUrl: envSet([OLLAMA_BASE_URL_ENV]),
    },
    mobileApp: {
      expoAccessToken: envSet(ENV.expoAccessToken),
    },
    shipping: {
      shippo: {
        testToken: envSet(ENV.shippoTestToken),
        liveToken: envSet(ENV.shippoLiveToken),
        mode: envSet(ENV.shippoMode),
        webhookSecret: envSet(ENV.shippoWebhookSecret),
      },
      shiprocket: {
        email: envSet(ENV.shiprocketEmail),
        password: envSet(ENV.shiprocketPassword),
        pickupLocationName: envSet(ENV.shiprocketPickupLocation),
        webhookToken: envSet(ENV.shiprocketWebhookToken),
      },
      steadfast: {
        apiKey: envSet(ENV.steadfastApiKey),
        secretKey: envSet(ENV.steadfastSecretKey),
        webhookToken: envSet(ENV.steadfastWebhookToken),
      },
    },
  };
}
