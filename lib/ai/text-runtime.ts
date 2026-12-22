/**
 * Which provider, key and model the AI text features use.
 *
 * Read by AI Studio, the Sales Agent and the admin status badges, so the
 * "is AI ready" answer is the same everywhere. It never imports `openai`:
 * the admin screens reach it through lib/ai-sales-agent/settings.ts.
 */

import { resolveAIProviderCredentials } from "@/lib/settings/credentials";
import {
  OLLAMA_BASE_URL_ENV,
  getAIProvider,
  isAIProviderId,
  isValidModelId,
  type AIKeyedProviderId,
  type AIProviderId,
} from "./providers";

const DEFAULT_OPENAI_TEXT_MODEL = "gpt-4.1-mini";

/** What the runtime reads from `settings.aiAuthoring` — raw or normalised. */
export type AITextSettingsLike = {
  provider?: unknown;
  apiKey?: string;
  textModel?: unknown;
  providers?: Partial<
    Record<
      AIKeyedProviderId,
      { apiKey?: string; textModel?: unknown; baseUrl?: unknown } | null
    >
  > | null;
};

/** What the Sales Agent adds: its own model per provider. */
export type AISalesAgentModelsLike = {
  providerModels?: Partial<
    Record<AIKeyedProviderId, { model?: unknown } | null>
  > | null;
};

export type AITextRuntime = {
  provider: AIProviderId;
  /** Resolved: the stored key, then the provider's env var. */
  apiKey?: string;
  /**
   * Omitted for OpenAI (the SDK's own default). Ollama's is as configured —
   * the client normalises and checks it (lib/ai/ollama-base-url.ts).
   */
  baseURL?: string;
  /** "" when a non-OpenAI provider has no model chosen yet. */
  textModel: string;
  /** A key is present, or the provider needs none. */
  hasKey: boolean;
};

function modelId(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return isValidModelId(trimmed) ? trimmed : "";
}

/**
 * The chosen provider and its own key and model. A store with no provider
 * saved is an OpenAI store: `aiAuthoring.apiKey` → `OPENAI_API_KEY`, and
 * `aiAuthoring.textModel` → `OPENAI_AUTHORING_TEXT_MODEL` → gpt-4.1-mini.
 * Every other provider has no hidden default model and never borrows another
 * provider's key.
 */
export function resolveAITextRuntime(
  aiAuthoring?: AITextSettingsLike | null,
): AITextRuntime {
  const provider: AIProviderId = isAIProviderId(aiAuthoring?.provider)
    ? aiAuthoring.provider
    : "openai";
  const def = getAIProvider(provider);
  const { apiKey } = resolveAIProviderCredentials(provider, aiAuthoring);

  const storedBaseUrl = aiAuthoring?.providers?.ollama?.baseUrl;
  const baseURL =
    provider === "ollama"
      ? (typeof storedBaseUrl === "string" && storedBaseUrl.trim()) ||
        process.env[OLLAMA_BASE_URL_ENV]?.trim() ||
        def.baseURL
      : def.baseURL;

  const textModel =
    provider === "openai"
      ? modelId(aiAuthoring?.textModel) ||
        modelId(process.env.OPENAI_AUTHORING_TEXT_MODEL) ||
        DEFAULT_OPENAI_TEXT_MODEL
      : modelId(aiAuthoring?.providers?.[provider]?.textModel);

  return {
    provider,
    ...(apiKey ? { apiKey } : {}),
    ...(baseURL ? { baseURL } : {}),
    textModel,
    hasKey: Boolean(apiKey) || !def.keyRequired,
  };
}

/** AI Studio can write: a key and a text model. */
export function isAIAuthoringTextReady(runtime: AITextRuntime): boolean {
  return runtime.hasKey && Boolean(runtime.textModel);
}

/**
 * The Sales Agent's model on a non-OpenAI provider: its own pick, else the
 * provider's text model. "" when neither is set.
 */
export function salesAgentProviderModel(
  runtime: AITextRuntime,
  aiSalesAgent?: AISalesAgentModelsLike | null,
): string {
  if (runtime.provider === "openai") return "";
  return (
    modelId(aiSalesAgent?.providerModels?.[runtime.provider]?.model) ||
    runtime.textModel
  );
}

/**
 * The Sales Agent can answer. OpenAI: a key (its model always has a default).
 * Others: a key and a model — the agent's own or the provider's text model.
 */
export function isAISalesAgentTextReady(
  runtime: AITextRuntime,
  aiSalesAgent?: AISalesAgentModelsLike | null,
): boolean {
  if (runtime.provider === "openai") return Boolean(runtime.apiKey);
  return (
    runtime.hasKey && Boolean(salesAgentProviderModel(runtime, aiSalesAgent))
  );
}
