import "server-only";

import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Readable } from "node:stream";

/**
 * Where Storify reaches an admin's Ollama, and the one road there.
 *
 * Ollama usually runs next to the store — localhost or a box on the private
 * network — so loopback and RFC 1918 addresses are allowed, unlike the
 * public-only rule remote images follow (lib/media-upload/remote-image.ts).
 * What is refused is what no Ollama lives on and an attacker would aim at:
 * link-local (169.254.0.0/16 holds the cloud metadata service, fe80::/10),
 * the unspecified address and multicast. The rule is applied to every
 * address a host name resolves to, when the connection is made — a DNS
 * answer cannot change between the check and the connect — and redirects
 * are never followed, so the stored key cannot be bounced somewhere else.
 */

export class OllamaBaseUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OllamaBaseUrlError";
  }
}

const REFUSED_ADDRESS =
  "The Ollama base URL points to a link-local, unspecified or multicast address.";

function isAllowedIPv4(address: string): boolean {
  const [a, b] = address.split(".").map(Number);
  if (a === 0) return false; // 0.0.0.0/8, the unspecified address
  if (a === 169 && b === 254) return false; // link-local, the metadata service
  if (a >= 224) return false; // multicast and the reserved/broadcast range
  return true;
}

/** An IPv6 address as its eight 16-bit groups. */
function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase().split("%")[0];
  // A trailing dotted IPv4 (::ffff:169.254.169.254) is two more groups.
  const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (net.isIP(dotted[1]) !== 4) return null;
    const [a, b, c, d] = dotted[1].split(".").map(Number);
    text = `${text.slice(0, -dotted[1].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail].map(
    (group) => Number.parseInt(group, 16),
  );
  return groups.length === 8 && groups.every((group) => group >= 0 && group <= 0xffff)
    ? groups
    : null;
}

function isAllowedIPv6(address: string): boolean {
  const g = ipv6Groups(address);
  if (!g) return false;
  if (g.every((group) => group === 0)) return false; // ::, unspecified
  if ((g[0] & 0xffc0) === 0xfe80) return false; // fe80::/10, link-local
  if ((g[0] & 0xff00) === 0xff00) return false; // ff00::/8, multicast
  const embedded = (hi: number, lo: number) =>
    `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  // An IPv4 address carried inside IPv6 is judged as itself: mapped
  // (::ffff:a.b.c.d), compatible (::a.b.c.d) and NAT64 (64:ff9b::a.b.c.d).
  if (g.slice(0, 5).every((group) => group === 0) && g[5] === 0xffff) {
    return isAllowedIPv4(embedded(g[6], g[7]));
  }
  if (g.slice(0, 6).every((group) => group === 0) && !(g[6] === 0 && g[7] === 1)) {
    return isAllowedIPv4(embedded(g[6], g[7]));
  }
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((group) => group === 0)) {
    return isAllowedIPv4(embedded(g[6], g[7]));
  }
  return true;
}

/** Whether Ollama may be reached at this IP address. */
export function isAllowedOllamaAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return isAllowedIPv4(address);
  if (family === 6) return isAllowedIPv6(address);
  return false;
}

/**
 * The base URL as stored and used: http or https, no credentials, query or
 * fragment, no trailing slash; an empty path becomes `/v1` and any other path
 * must end in `/v1` (Ollama's OpenAI-compatible API). An IP written into the
 * URL is judged here; a host name when it is resolved.
 */
export function normalizeOllamaBaseUrl(raw: string): string {
  const text = raw.trim();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new OllamaBaseUrlError("The Ollama base URL is not a valid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new OllamaBaseUrlError("The Ollama base URL must start with http:// or https://.");
  }
  if (url.username || url.password) {
    throw new OllamaBaseUrlError("The Ollama base URL must not contain a user name or password.");
  }
  if (url.search || url.hash || /[?#]/.test(text)) {
    throw new OllamaBaseUrlError("The Ollama base URL must not contain a query or a fragment.");
  }
  const path = url.pathname.replace(/\/+$/, "");
  if (path && !path.endsWith("/v1")) {
    throw new OllamaBaseUrlError("The Ollama base URL must end in /v1, e.g. http://localhost:11434/v1.");
  }
  const literal = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(literal) && !isAllowedOllamaAddress(literal)) {
    throw new OllamaBaseUrlError(REFUSED_ADDRESS);
  }
  return `${url.protocol}//${url.host}${path || "/v1"}`;
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number,
) => void;

type Resolver = (
  hostname: string,
  options: dns.LookupAllOptions,
  callback: (error: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void,
) => void;

/**
 * A `lookup` for `http.request` that refuses a host when any address it
 * resolves to is not allowed. Node calls it when it connects, so the address
 * checked is the address used. Modelled on `createSafeLookup`.
 */
export function createOllamaLookup(resolver: Resolver = dns.lookup as unknown as Resolver) {
  return (hostname: string, options: dns.LookupOptions, callback: LookupCallback) => {
    resolver(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error, "", 0);
        return;
      }
      if (
        addresses.length === 0 ||
        addresses.some((entry) => !isAllowedOllamaAddress(entry.address))
      ) {
        callback(new OllamaBaseUrlError(REFUSED_ADDRESS) as NodeJS.ErrnoException, "", 0);
        return;
      }
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    });
  };
}

/**
 * The same rule asked up front, for a clear answer when the URL is saved or
 * tested: refused when the host resolves to a refused address. A host that
 * does not resolve right now is left to the connection to report.
 */
export async function assertOllamaHostAllowed(
  baseUrl: string,
  resolver: Resolver = dns.lookup as unknown as Resolver,
): Promise<void> {
  const hostname = new URL(baseUrl).hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(hostname)) {
    if (!isAllowedOllamaAddress(hostname)) throw new OllamaBaseUrlError(REFUSED_ADDRESS);
    return;
  }
  const addresses = await new Promise<dns.LookupAddress[] | null>((resolve) =>
    resolver(hostname, { all: true }, (error, found) => resolve(error ? null : found)),
  );
  if (addresses?.some((entry) => !isAllowedOllamaAddress(entry.address))) {
    throw new OllamaBaseUrlError(REFUSED_ADDRESS);
  }
}

function requestUrl(input: RequestInfo | URL): URL {
  if (input instanceof URL) return input;
  return new URL(typeof input === "string" ? input : input.url);
}

async function bodyBytes(body: BodyInit | null | undefined): Promise<Buffer | null> {
  if (body === null || body === undefined) return null;
  if (typeof body === "string") return Buffer.from(body);
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  return Buffer.from(await new Response(body).arrayBuffer());
}

/**
 * A `fetch` for the OpenAI SDK's Ollama client, on `node:http`/`node:https`
 * with the lookup above. The response streams (`Readable.toWeb`), so the
 * Sales Agent's streamed replies arrive as Ollama writes them; a 3xx is
 * refused rather than followed.
 */
export function createOllamaFetch(
  options: { lookup?: ReturnType<typeof createOllamaLookup> } = {},
): typeof fetch {
  const lookup = options.lookup ?? createOllamaLookup();
  return async (input, init) => {
    const url = requestUrl(input);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new OllamaBaseUrlError("The Ollama base URL must start with http:// or https://.");
    }
    // An address written into the URL is connected to without a lookup.
    const literal = url.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(literal) && !isAllowedOllamaAddress(literal)) {
      throw new OllamaBaseUrlError(REFUSED_ADDRESS);
    }
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    const body = await bodyBytes(init?.body);
    if (body) headers.set("content-length", String(body.length));

    return new Promise<Response>((resolve, reject) => {
      const transport = url.protocol === "https:" ? https : http;
      const request = transport.request(
        url,
        {
          method,
          headers: Object.fromEntries(headers.entries()),
          lookup: lookup as unknown as net.LookupFunction,
          signal: init?.signal ?? undefined,
        },
        (response) => {
          const status = response.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            response.destroy();
            reject(new OllamaBaseUrlError("The Ollama server answered with a redirect, which is not followed."));
            return;
          }
          const responseHeaders = new Headers();
          for (const [key, value] of Object.entries(response.headers)) {
            if (Array.isArray(value)) value.forEach((entry) => responseHeaders.append(key, entry));
            else if (value !== undefined) responseHeaders.set(key, value);
          }
          const empty = status === 204 || status === 304 || method === "HEAD";
          if (empty) response.resume();
          resolve(
            new Response(
              empty ? null : (Readable.toWeb(response) as unknown as ReadableStream<Uint8Array>),
              { status, statusText: response.statusMessage, headers: responseHeaders },
            ),
          );
        },
      );
      request.on("error", reject);
      request.end(body ?? undefined);
    });
  };
}
