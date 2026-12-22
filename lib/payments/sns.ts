import crypto from "crypto";

/**
 * Amazon SNS messages, as bKash's webhook delivers them: proving one came from
 * SNS, and confirming a subscription without letting the request choose what
 * this server fetches.
 *
 * The neighbour app opened whatever `SubscribeURL` a request carried, before
 * checking anything — any URL, from inside the store's network. Here nothing is
 * fetched until the message's signature checks out against a certificate
 * served by SNS itself, and the only hosts ever fetched are SNS's own.
 */

export interface SnsMessage {
  Type: "Notification" | "SubscriptionConfirmation" | "UnsubscribeConfirmation" | string;
  MessageId: string;
  TopicArn: string;
  Subject?: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: string;
  Signature: string;
  SigningCertURL: string;
  SubscribeURL?: string;
  UnsubscribeURL?: string;
  Token?: string;
}

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_CERT_BYTES = 16 * 1024;
const MAX_CACHED_CERTS = 8;

/** `sns.<region>.amazonaws.com` (or the China partition's `.com.cn`). */
const SNS_HOST = /^sns\.([a-z0-9-]+)\.amazonaws\.com(\.cn)?$/;

/** The region an SNS topic lives in: `arn:aws:sns:<region>:<account>:<name>`. */
function topicRegion(topicArn: string): string | undefined {
  const parts = String(topicArn || "").split(":");
  return parts.length >= 6 && parts[0] === "arn" && parts[2] === "sns"
    ? parts[3]
    : undefined;
}

/**
 * Whether a URL is SNS's own, in the topic's region: https, the SNS host, no
 * credentials, no port. The only URLs this module ever fetches.
 */
export function isSnsUrl(value: unknown, topicArn: string): boolean {
  let url: URL;
  try {
    url = new URL(String(value || ""));
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    return false;
  }
  const match = SNS_HOST.exec(url.hostname);
  return Boolean(match && match[1] === topicRegion(topicArn));
}

/** The message's own fields, read defensively from a parsed body. */
export function readSnsMessage(body: unknown): SnsMessage | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const required = [
    "Type",
    "MessageId",
    "TopicArn",
    "Message",
    "Timestamp",
    "SignatureVersion",
    "Signature",
    "SigningCertURL",
  ];
  for (const key of required) {
    if (typeof record[key] !== "string" || !record[key]) return null;
  }
  for (const key of ["Subject", "SubscribeURL", "UnsubscribeURL", "Token"]) {
    if (record[key] !== undefined && record[key] !== null && typeof record[key] !== "string") {
      return null;
    }
  }
  return record as unknown as SnsMessage;
}

/** The string SNS signed, by its documented field order for each type. */
function stringToSign(message: SnsMessage): string | null {
  const keys =
    message.Type === "Notification"
      ? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"]
      : message.Type === "SubscriptionConfirmation" ||
          message.Type === "UnsubscribeConfirmation"
        ? ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"]
        : null;
  if (!keys) return null;
  let out = "";
  for (const key of keys) {
    const value = (message as unknown as Record<string, unknown>)[key];
    // Subject is the only optional one, and is left out when absent.
    if (value === undefined || value === null) {
      if (key === "Subject") continue;
      return null;
    }
    out += `${key}\n${String(value)}\n`;
  }
  return out;
}

const certCache = new Map<string, string>();

async function fetchSigningCert(url: string): Promise<string> {
  const cached = certCache.get(url);
  if (cached) return cached;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`SNS certificate fetch failed: HTTP ${response.status}`);
  const pem = await response.text();
  if (pem.length > MAX_CERT_BYTES || !pem.includes("-----BEGIN CERTIFICATE-----")) {
    throw new Error("SNS certificate fetch failed: not a certificate");
  }
  if (certCache.size >= MAX_CACHED_CERTS) {
    const oldest = certCache.keys().next().value;
    if (oldest !== undefined) certCache.delete(oldest);
  }
  certCache.set(url, pem);
  return pem;
}

/**
 * Whether SNS signed this message: the certificate comes only from SNS's own
 * host in the topic's region, and the signature is checked over the fields
 * SNS signs (SHA1 for SignatureVersion 1, SHA256 for 2). Throws only when the
 * certificate could not be fetched — an outage, worth a retry.
 */
export async function verifySnsMessage(message: SnsMessage): Promise<boolean> {
  const algorithm =
    message.SignatureVersion === "1"
      ? "RSA-SHA1"
      : message.SignatureVersion === "2"
        ? "RSA-SHA256"
        : null;
  if (!algorithm) return false;
  if (!isSnsUrl(message.SigningCertURL, message.TopicArn)) return false;
  if (!new URL(message.SigningCertURL).pathname.endsWith(".pem")) return false;
  const signed = stringToSign(message);
  if (!signed) return false;

  const cert = await fetchSigningCert(message.SigningCertURL);
  try {
    return crypto
      .createVerify(algorithm)
      .update(signed, "utf8")
      .verify(cert, message.Signature, "base64");
  } catch {
    return false;
  }
}

/**
 * Confirms a subscription by opening its SubscribeURL — only after the
 * message verified, and only on SNS's own host.
 */
export async function confirmSnsSubscription(message: SnsMessage): Promise<void> {
  if (!message.SubscribeURL || !isSnsUrl(message.SubscribeURL, message.TopicArn)) {
    throw new Error("SNS SubscribeURL is not an SNS URL");
  }
  const response = await fetch(message.SubscribeURL, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`SNS subscription confirmation failed: HTTP ${response.status}`);
  }
}
