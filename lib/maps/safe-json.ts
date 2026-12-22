import https from "node:https";
import net from "node:net";
import { createSafeLookup, isPublicAddress } from "@/lib/media-upload/remote-image";

/**
 * One JSON GET to an address the store typed in (its own routing server,
 * module spec §11), made so that address cannot be used to reach the store's
 * own network: https only, no credentials in the link, and the host must
 * resolve to public addresses at the moment the connection is made
 * (`createSafeLookup`, the same guard remote image imports use). No
 * redirects are followed.
 */
export interface JsonRequestOptions {
  headers?: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
}

export type JsonTransport = (url: URL, options: JsonRequestOptions) => Promise<unknown>;

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

/** Why a link cannot be used for a server-side request, or null when it can. */
export function unsafeUrlReason(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "is not a valid link";
  }
  if (url.protocol !== "https:") return "must start with https://";
  if (url.username || url.password) return "must not carry a user name or password";
  const literal = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(literal) && !isPublicAddress(literal)) return "points to a private network address";
  if (/^localhost$|\.local$|\.internal$/i.test(literal)) return "points to a private network address";
  return null;
}

export const safeGetJson: JsonTransport = (url, options) =>
  new Promise((resolve, reject) => {
    const reason = unsafeUrlReason(url.toString());
    if (reason) {
      reject(new UnsafeUrlError(`The link ${reason}.`));
      return;
    }
    const request = https.get(
      url,
      {
        lookup: createSafeLookup() as unknown as net.LookupFunction,
        timeout: options.timeoutMs,
        headers: { accept: "application/json", ...options.headers },
      },
      (response) => {
        if ((response.statusCode ?? 0) < 200 || (response.statusCode ?? 0) >= 300) {
          response.destroy();
          reject(new Error(`The service answered ${response.statusCode}.`));
          return;
        }
        const chunks: Buffer[] = [];
        let received = 0;
        response.on("data", (chunk: Buffer) => {
          received += chunk.length;
          if (received > options.maxBytes) {
            response.destroy();
            reject(new Error("The answer was too large."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch (error) {
            reject(error);
          }
        });
        response.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new Error("The service did not answer in time.")));
    request.on("error", reject);
  });
