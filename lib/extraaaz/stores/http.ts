import "server-only";

import http from "node:http";
import https from "node:https";
import { createSafeLookup } from "@/lib/media-upload/remote-image";

export interface StoreResponse<T = unknown> {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: T;
  text: string;
}

export class StoreHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: string,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 20_000;
const MAX_BYTES = 5 * 1024 * 1024;

/** Plain http is only for a store on this machine while developing. */
function allowInsecure(url: URL) {
  return process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1"].includes(url.hostname);
}

/**
 * A request to a seller's store. The host is the seller's own input, so the
 * connection refuses private and metadata addresses at connect time (the
 * address checked is the one used) and only speaks https in production.
 */
export async function storeRequest<T = unknown>(
  method: string,
  rawUrl: string,
  options: { headers?: Record<string, string>; body?: unknown } = {},
): Promise<StoreResponse<T>> {
  const url = new URL(rawUrl);
  const insecure = allowInsecure(url);
  if (url.protocol !== "https:" && !(insecure && url.protocol === "http:")) {
    throw new StoreHttpError("The store must be served over https", 0);
  }
  const payload = options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  const transport = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method,
        headers: {
          accept: "application/json",
          "user-agent": "LeeByKart-Network/1.0",
          ...(payload !== undefined ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) } : {}),
          ...options.headers,
        },
        timeout: TIMEOUT_MS,
        ...(insecure ? {} : { lookup: createSafeLookup() as never }),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) {
            req.destroy(new StoreHttpError("The store's response is too large", 0));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let body: unknown = text;
          try {
            body = text ? JSON.parse(text) : null;
          } catch {
            // Not JSON: keep the text.
          }
          const status = res.statusCode ?? 0;
          if (status >= 400) {
            const message =
              (body && typeof body === "object" && "message" in body && typeof (body as { message: unknown }).message === "string"
                ? (body as { message: string }).message
                : null) ?? `The store answered ${status}`;
            reject(new StoreHttpError(message, status, text.slice(0, 2000)));
            return;
          }
          resolve({ status, headers: res.headers, body: body as T, text });
        });
      },
    );
    req.on("timeout", () => req.destroy(new StoreHttpError("The store did not answer in time", 0)));
    req.on("error", (error) => reject(error instanceof StoreHttpError ? error : new StoreHttpError(error.message, 0)));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}
