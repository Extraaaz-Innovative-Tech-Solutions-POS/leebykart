/**
 * POST /api/admin/settings/test-ai
 * Verify an AI provider's key works, and list the models it offers. Tests
 * the key from the request body when provided (the unsaved form value);
 * otherwise that provider's stored/env-resolved key. Never echoes any key,
 * or the provider's own error text, back.
 */

import { NextResponse } from "next/server";
import { APIConnectionError, APIConnectionTimeoutError } from "openai";
import { getSettings } from "@/models/settings.model";
import { resolveAIProviderCredentials } from "@/lib/settings/credentials";
import {
  getAIProvider,
  isAIProviderId,
  isValidModelId,
  type AIProviderDef,
} from "@/lib/ai/providers";
import { resolveAITextRuntime, type AITextRuntime } from "@/lib/ai/text-runtime";
import { createAIProviderSDKClient, createAITextClient } from "@/lib/ai/client";
import {
  OllamaBaseUrlError,
  assertOllamaHostAllowed,
  normalizeOllamaBaseUrl,
} from "@/lib/ai/ollama-base-url";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";

const TestAiSchema = z.object({
  provider: z.string().max(40).optional(),
  apiKey: z.string().max(500).optional(),
  /** Ollama's unsaved base URL; checked like a saved one. */
  baseUrl: z.string().max(2048).optional(),
  /** The text model on the form, saved or not: one tiny request is sent to it. */
  model: z.string().max(128).optional(),
});

/** Enough for any picker; OpenRouter alone lists a few hundred. */
const MAX_MODELS = 500;
/** Pages are followed only this far, whatever a provider's pagination says. */
const MAX_LISTED = 2000;

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

/**
 * Why the chosen model did not answer, in our words. A provider lists models
 * a key cannot use — Gemini still lists models it has retired for new users —
 * so a key that lists fine can still fail on its first real request.
 */
function modelCheckFailure(
  def: AIProviderDef,
  model: string,
  error: unknown,
  timeoutMs: number,
): string {
  // No HTTP status at all: the provider never answered, or never let us in.
  if (error instanceof APIConnectionTimeoutError) {
    return `"${model}" did not answer within ${timeoutMs / 1000} seconds — ${def.label} may be overloaded. Try again shortly.`;
  }
  if (error instanceof APIConnectionError) {
    return `Could not connect to ${def.label} to try "${model}". Check the network and try again.`;
  }
  const status = statusOf(error);
  if (status === 404) {
    return `${def.label} says "${model}" is not available for this key (unknown or retired). Pick another model.`;
  }
  if (status === 429) {
    return `"${model}" has no quota left on this ${def.label} key. Check the plan and billing, or pick another model.`;
  }
  if (status === 401 || status === 403) {
    return `${def.label} does not let this key use "${model}".`;
  }
  if (status === 400) {
    return `${def.label} refused a test request to "${model}". Pick another model.`;
  }
  if (status !== undefined && status >= 500) {
    return `${def.label} is busy serving "${model}" right now. Try again shortly.`;
  }
  return `Could not get an answer from "${model}" on ${def.label}. Try again.`;
}

/**
 * One short request to the model the form has chosen, through the same
 * client AI Studio and the Sales Agent use (the Gemini shim included).
 */
async function checkModel(runtime: AITextRuntime, def: AIProviderDef) {
  const model = runtime.textModel;
  // Local models load slowly on their first request.
  const timeout = runtime.provider === "ollama" ? 120_000 : 30_000;
  try {
    await createAITextClient(runtime, { maxRetries: 0, timeout }).responses.create({
      model,
      input: "Reply with: ok",
    });
    return { model, ok: true, message: `"${model}" answered.` };
  } catch (error) {
    console.warn(`[ai] test connection: ${def.label} model check failed`, error);
    return { model, ok: false, message: modelCheckFailure(def, model, error, timeout) };
  }
}

export const POST = withApi(
  {
    auth: "admin",
    demo: "block-mutations",
    // Every test reaches an outside service (or sends real mail), so it is
    // throttled like test-carrier rather than left to the admin's patience.
    rateLimit: { action: "admin:settings:test-ai", preset: "strict" },
  },
  async ({ request }) => {
    let candidateKey = "";
    let candidateBaseUrl = "";
    let candidateModel = "";
    let requestedProvider: string | undefined;
    try {
      const body = TestAiSchema.parse(await request.json());
      if (typeof body.apiKey === "string") candidateKey = body.apiKey.trim();
      if (typeof body.baseUrl === "string") candidateBaseUrl = body.baseUrl.trim();
      if (typeof body.model === "string") candidateModel = body.model.trim();
      requestedProvider = body.provider;
    } catch {
      // Empty body is fine — test the stored provider with its stored key.
    }

    const settings = await getSettings();
    if (requestedProvider !== undefined && !isAIProviderId(requestedProvider)) {
      return NextResponse.json(
        { success: false, message: "Unknown AI provider.", models: [] },
        { status: 400 },
      );
    }
    const provider =
      requestedProvider ?? resolveAITextRuntime(settings.aiAuthoring).provider;
    const def = getAIProvider(provider);

    const apiKey =
      candidateKey ||
      resolveAIProviderCredentials(provider, settings.aiAuthoring).apiKey ||
      "";
    if (!apiKey && def.keyRequired) {
      return NextResponse.json(
        {
          success: false,
          message: `No ${def.label} API key to test. Enter a key or set ${def.envKey} in the environment.`,
          models: [],
        },
        { status: 400 },
      );
    }

    // Ollama runs where the admin says: the typed URL, else the stored or env
    // one — refused before anything is sent if it points somewhere it may not.
    let baseURL = def.baseURL;
    if (provider === "ollama") {
      try {
        baseURL = normalizeOllamaBaseUrl(
          candidateBaseUrl ||
            resolveAITextRuntime({ provider, providers: settings.aiAuthoring?.providers })
              .baseURL ||
            "",
        );
        await assertOllamaHostAllowed(baseURL);
      } catch (error) {
        if (!(error instanceof OllamaBaseUrlError)) throw error;
        return NextResponse.json(
          { success: false, message: error.message, models: [] },
          { status: 400 },
        );
      }
    }

    try {
      const client = createAIProviderSDKClient(
        {
          provider,
          ...(apiKey ? { apiKey } : {}),
          ...(baseURL ? { baseURL } : {}),
          textModel: "",
          hasKey: true,
        },
        { timeout: 15000, maxRetries: 0 },
      );

      const ids = new Set<string>();
      let listed = 0;
      for await (const model of client.models.list()) {
        // Gemini lists "models/gemini-…"; the chat endpoint takes the bare id.
        const id =
          typeof model?.id === "string"
            ? provider === "gemini"
              ? model.id.replace(/^models\//, "")
              : model.id
            : "";
        if (id) ids.add(id);
        if (++listed >= MAX_LISTED) break;
      }
      const models = [...ids].sort((a, b) => a.localeCompare(b)).slice(0, MAX_MODELS);

      // The key works; now the model. OpenAI's blank model is its default.
      const model =
        candidateModel ||
        (provider === "openai" ? resolveAITextRuntime({ provider }).textModel : "");
      const modelCheck =
        model && isValidModelId(model)
          ? await checkModel(
              {
                provider,
                ...(apiKey ? { apiKey } : {}),
                ...(baseURL ? { baseURL } : {}),
                textModel: model,
                hasKey: true,
              },
              def,
            )
          : undefined;

      return NextResponse.json({
        success: true,
        message: `Connection successful. The ${def.label} key is valid.`,
        models,
        ...(modelCheck ? { modelCheck } : {}),
      });
    } catch (error) {
      const upstream =
        typeof error === "object" && error !== null
          ? (error as { status?: number }).status
          : undefined;
      const status = upstream === 401 || upstream === 403 ? 400 : 502;
      const message =
        status === 400
          ? `${def.label} rejected the key. Check that it is correct and active.`
          : `Could not reach ${def.label}. Check the key and your network, then try again.`;
      return NextResponse.json({ success: false, message, models: [] }, { status });
    }
  },
);
