import "server-only";

import OpenAI from "openai";
import { OLLAMA_DEFAULT_BASE_URL, getAIProvider } from "./providers";
import { createOllamaFetch, normalizeOllamaBaseUrl } from "./ollama-base-url";
import { responsesOverChat } from "./responses-over-chat";
import type { AITextRuntime } from "./text-runtime";

/**
 * The one method the text features call. Typed loosely on purpose: the SDK's
 * overloaded `APIPromise` signature cannot be met by a wrapper or a shim, and
 * every caller already casts the response to the shape it reads.
 */
export type AITextClient = {
  responses: {
    create(body: Record<string, unknown>, options?: unknown): Promise<unknown>;
  };
};

/**
 * A `fetch` that hands the SDK error bodies in the shape it reads. Gemini's
 * OpenAI-compatible endpoint answers errors as an array — `[{"error":{…}}]` —
 * and the SDK looks for `body.error`, so a retired model or an exhausted
 * quota surfaced as "404 status code (no body)" in the logs and the Sales
 * Agent's error records. A success is passed through untouched.
 */
export function objectErrorBodies(): typeof fetch {
  return async (input, init) => {
    const response = await globalThis.fetch(input, init);
    if (response.ok) return response;
    const text = await response.text();
    let body = text;
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed) && parsed.length === 1 && typeof parsed[0] === "object") {
        body = JSON.stringify(parsed[0]);
      }
    } catch {
      // Not JSON: the SDK shows it as it is.
    }
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}

/**
 * The SDK client for a runtime's provider: OpenAI on the SDK's default URL,
 * every other provider on its own base URL with its own key.
 *
 * The SDK reads OPENAI_API_KEY, OPENAI_ORG_ID, OPENAI_PROJECT_ID,
 * OPENAI_ADMIN_KEY and OPENAI_BASE_URL from the environment for any option
 * left out, so a non-OpenAI client always gets its key, its base URL and an
 * explicit null for the rest — otherwise a store with both keys set would
 * send OpenAI's org header (or key) to api.x.ai.
 */
export function createAIProviderSDKClient(
  runtime: AITextRuntime,
  options: { timeout?: number; maxRetries?: number } = {},
): OpenAI {
  const def = getAIProvider(runtime.provider);
  if (!runtime.apiKey && def.keyRequired) {
    throw new Error(`${def.label} API key is not configured`);
  }
  if (runtime.provider === "openai") {
    return new OpenAI({ apiKey: runtime.apiKey, ...options });
  }
  if (runtime.provider === "ollama") {
    // The admin's own server: its URL is checked here as well as on save,
    // every connection goes through the address guard and no redirect is
    // followed. A local Ollama takes no key, but the SDK refuses an empty
    // one, so a placeholder stands in. Local models answer slowly.
    return new OpenAI({
      apiKey: runtime.apiKey || "ollama",
      baseURL: normalizeOllamaBaseUrl(runtime.baseURL || OLLAMA_DEFAULT_BASE_URL),
      organization: null,
      project: null,
      adminAPIKey: null,
      timeout: 120_000,
      fetch: createOllamaFetch(),
      ...options,
    });
  }
  return new OpenAI({
    apiKey: runtime.apiKey,
    baseURL: runtime.baseURL ?? def.baseURL,
    organization: null,
    project: null,
    adminAPIKey: null,
    ...(runtime.provider === "gemini" ? { fetch: objectErrorBodies() } : {}),
    ...options,
  });
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

/** The same request without `text.format` (and without `text` once empty). */
function withoutTextFormat(body: Record<string, unknown>) {
  const { text, ...rest } = body;
  const { format: _format, ...textRest } = (text ?? {}) as Record<string, unknown>;
  return Object.keys(textRest).length ? { ...rest, text: textRest } : rest;
}

/**
 * The text client for the chosen provider. A provider that refuses
 * structured output (`text.format`) with a 400 gets the request once more
 * without it: the authoring prompt already asks for JSON and the parser is
 * lenient, so a plain reply still lands in the form. A Chat-only provider
 * (`api: "chat"`) is spoken to through the Responses-over-Chat shim, which
 * does the same with `response_format`.
 */
export function createAITextClient(
  runtime: AITextRuntime,
  options: { timeout?: number; maxRetries?: number } = {},
): AITextClient {
  const client = createAIProviderSDKClient(runtime, options);
  const def = getAIProvider(runtime.provider);
  const label = def.label;

  if (def.api === "chat") {
    return responsesOverChat(
      {
        chat: {
          completions: {
            create: (body, options) =>
              client.chat.completions.create(body as never, options as never) as Promise<unknown>,
          },
        },
      },
      label,
    );
  }

  const create = (body: Record<string, unknown>, options?: unknown) =>
    client.responses.create(body as never, options as never) as Promise<unknown>;

  if (runtime.provider === "openai") return { responses: { create } };

  return {
    responses: {
      async create(body, options) {
        try {
          return await create(body, options);
        } catch (error) {
          const text = body.text as { format?: unknown } | undefined;
          if (!text?.format || statusOf(error) !== 400) throw error;
          console.warn(
            `[ai] ${label} refused structured output; retrying once without text.format`,
          );
          return create(withoutTextFormat(body), options);
        }
      },
    },
  };
}
