/**
 * The AI text providers a store can choose in Settings → AI.
 *
 * One registry, read by the server (runtime, client factory, Sales Agent
 * params) and by the admin screens (provider picker, model suggestions,
 * reasoning efforts). It must stay free of `openai` and every server-only
 * import: a client component reaches it through lib/ai-sales-agent/settings.ts.
 *
 * OpenAI keeps the legacy fields (`aiAuthoring.apiKey`, `aiAuthoring.textModel`,
 * `aiSalesAgent.model`), so a store that never picks a provider behaves as it
 * always has. Every other provider is a "keyed" one: its key and model live
 * under `aiAuthoring.providers.<id>` and `aiSalesAgent.providerModels.<id>`.
 * Credential paths, env keys, env sources, the schema and the settings types
 * are all derived from `AI_KEYED_PROVIDER_IDS`, so adding a provider is adding
 * it here.
 *
 * Images are not part of this: they always use OpenAI.
 */

/** Every provider except OpenAI, which keeps the legacy settings fields. */
export const AI_KEYED_PROVIDER_IDS = [
  "openrouter",
  "xai",
  "deepseek",
  "gemini",
  "ollama",
] as const;

export type AIKeyedProviderId = (typeof AI_KEYED_PROVIDER_IDS)[number];

export const AI_PROVIDER_IDS = ["openai", ...AI_KEYED_PROVIDER_IDS] as const;

export type AIProviderId = (typeof AI_PROVIDER_IDS)[number];

export type AIReasoningEffort = "minimal" | "low" | "medium" | "high";

/** What the provider picker says about cost (`admin.settings.ai.badges`). */
export type AIProviderBadge = "paid" | "free_tier" | "self_hosted";

export type AIProviderDef = {
  id: AIProviderId;
  /** A brand name, shown as is. */
  label: string;
  badge: AIProviderBadge;
  /** "responses" speaks the Responses API; "chat" goes through a shim. */
  api: "responses" | "chat";
  /**
   * Omitted for OpenAI: the SDK's own default. Ollama's is only the default:
   * the admin sets their own (`providers.ollama.baseUrl`, then OLLAMA_BASE_URL).
   */
  baseURL?: string;
  /** The env var that supplies the key when Settings holds none. */
  envKey: string;
  keyRequired: boolean;
  /** Offered in the model picker. Suggestions only, never a default. */
  suggestedModels: readonly string[];
  /** How an image reaches the model for alt text. */
  vision: "url" | "data-url";
  /** A model alt text always uses, whatever the text model is. */
  visionModel?: string;
  /** The efforts the Sales Agent may send. Empty = none. */
  reasoningEfforts: readonly AIReasoningEffort[];
  /**
   * Whether `temperature` may be sent. OpenAI: only for non-reasoning models.
   * Others: only when no reasoning effort is chosen.
   */
  temperature: boolean;
  /** Where an admin creates a key. */
  keyHelpUrl: string;
};

const LOW_TO_HIGH: readonly AIReasoningEffort[] = ["low", "medium", "high"];

/** Ollama on the Storify server itself, when no base URL is set. */
export const OLLAMA_DEFAULT_BASE_URL = "http://localhost:11434/v1";
/** The env var a base URL falls back to before the default. */
export const OLLAMA_BASE_URL_ENV = "OLLAMA_BASE_URL";

export const AI_PROVIDERS: Readonly<Record<AIProviderId, AIProviderDef>> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    badge: "paid",
    api: "responses",
    envKey: "OPENAI_API_KEY",
    keyRequired: true,
    suggestedModels: ["gpt-4.1-mini", "gpt-4.1", "gpt-5-mini", "gpt-5"],
    vision: "url",
    reasoningEfforts: ["minimal", "low", "medium", "high"],
    temperature: true,
    keyHelpUrl: "https://platform.openai.com/api-keys",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    badge: "paid",
    api: "responses",
    baseURL: "https://openrouter.ai/api/v1",
    envKey: "OPENROUTER_API_KEY",
    keyRequired: true,
    // Hundreds of models; the picker loads them from /models instead.
    suggestedModels: [],
    vision: "url",
    reasoningEfforts: LOW_TO_HIGH,
    temperature: false,
    keyHelpUrl: "https://openrouter.ai/settings/keys",
  },
  xai: {
    id: "xai",
    label: "xAI Grok",
    badge: "paid",
    api: "responses",
    baseURL: "https://api.x.ai/v1",
    envKey: "XAI_API_KEY",
    keyRequired: true,
    suggestedModels: ["grok-4.7", "grok-4.3"],
    vision: "url",
    reasoningEfforts: LOW_TO_HIGH,
    temperature: true,
    keyHelpUrl: "https://console.x.ai",
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    badge: "paid",
    api: "responses",
    baseURL: "https://api.deepseek.com",
    envKey: "DEEPSEEK_API_KEY",
    keyRequired: true,
    suggestedModels: ["deepseek-flash", "deepseek-v4-pro"],
    vision: "url",
    visionModel: "deepseek-flash",
    reasoningEfforts: LOW_TO_HIGH,
    temperature: true,
    keyHelpUrl: "https://platform.deepseek.com/api_keys",
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    badge: "free_tier",
    // Gemini's OpenAI-compatible endpoint has Chat Completions only: the
    // calls go through lib/ai/responses-over-chat.ts.
    api: "chat",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    envKey: "GEMINI_API_KEY",
    keyRequired: true,
    suggestedModels: ["gemini-3.8-flash"],
    // Gemini does not fetch image URLs itself.
    vision: "data-url",
    // No `minimal`: Gemini 3 answers 400 "Thinking level MINIMAL is not
    // supported". A stored "minimal" reads as "" (provider default) through
    // the Sales Agent normaliser.
    reasoningEfforts: LOW_TO_HIGH,
    temperature: true,
    keyHelpUrl: "https://aistudio.google.com/apikey",
  },
  ollama: {
    id: "ollama",
    label: "Ollama",
    badge: "self_hosted",
    api: "responses",
    baseURL: OLLAMA_DEFAULT_BASE_URL,
    envKey: "OLLAMA_API_KEY",
    // A local Ollama takes no key; Ollama Cloud does.
    keyRequired: false,
    // Whatever the admin has pulled: Test connection lists it.
    suggestedModels: [],
    vision: "data-url",
    reasoningEfforts: LOW_TO_HIGH,
    temperature: true,
    keyHelpUrl: "https://ollama.com/download",
  },
};

/** One value per keyed provider, built from its id. */
export function mapKeyedProviders<T>(
  build: (id: AIKeyedProviderId) => T,
): Record<AIKeyedProviderId, T> {
  return Object.fromEntries(
    AI_KEYED_PROVIDER_IDS.map((id) => [id, build(id)]),
  ) as Record<AIKeyedProviderId, T>;
}

export function isAIProviderId(value: unknown): value is AIProviderId {
  return (
    typeof value === "string" &&
    (AI_PROVIDER_IDS as readonly string[]).includes(value)
  );
}

export function isAIKeyedProviderId(value: unknown): value is AIKeyedProviderId {
  return (
    typeof value === "string" &&
    (AI_KEYED_PROVIDER_IDS as readonly string[]).includes(value)
  );
}

/** The provider's definition; an unknown id reads as OpenAI. */
export function getAIProvider(id: unknown): AIProviderDef {
  return AI_PROVIDERS[isAIProviderId(id) ? id : "openai"];
}

/**
 * A model id as providers spell them: `gpt-5-mini`, `grok-4.7`,
 * `deepseek/deepseek-chat:free`, `llama3.1:8b`, `models/gemini-…`. No spaces,
 * no leading dot or slash (so no `../`), at most 128 characters.
 */
export const AI_MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:\/@+-]{0,127}$/;

export function isValidModelId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    AI_MODEL_ID_PATTERN.test(value) &&
    !value.includes("..")
  );
}

/**
 * OpenAI's reasoning models take `reasoning.effort` and refuse `temperature`.
 * The `-chat` variants (`gpt-5-chat-latest`) are the exception: they are
 * chat models that take temperature.
 */
export function isOpenAIReasoningModel(model: string): boolean {
  return /^(gpt-5|o\d)/.test(model) && !model.includes("-chat");
}

/**
 * The effort to send an OpenAI model, or undefined for a model that takes
 * none. `minimal` exists only on the GPT-5 base models; the stored default is
 * "minimal", so every other reasoning model gets the nearest one it accepts.
 */
export function openAIEffortFor(
  model: string,
  effort: AIReasoningEffort,
): AIReasoningEffort | undefined {
  if (!isOpenAIReasoningModel(model)) return undefined;
  if (effort === "minimal" && !/^gpt-5(-mini|-nano)?$/.test(model)) return "low";
  return effort;
}
