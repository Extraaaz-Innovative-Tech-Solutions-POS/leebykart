import {
  getAIProvider,
  isAIProviderId,
  type AIKeyedProviderId,
  type AIProviderId,
} from "@/lib/ai/providers";
import type { CredentialMetaMap } from "@/lib/settings/credential-fields";

/** The part of the admin payload the status reads — the AI tab's and the nav's. */
export type AiStatusSettings = {
  aiAuthoring?: {
    provider?: unknown;
    apiKey?: string | null;
    providers?: Partial<
      Record<AIKeyedProviderId, { apiKey?: string | null; textModel?: string }>
    >;
  };
  _meta?: {
    credentials?: CredentialMetaMap;
    envSources?: {
      ai?: {
        apiKey?: boolean;
        providers?: Partial<Record<AIKeyedProviderId, { apiKey?: boolean }>>;
      };
    };
  };
};

export type AiProviderStatus = {
  provider: AIProviderId;
  /** Where the chosen provider's key is saved (`aiAuthoring.apiKey` for OpenAI). */
  keyPath: string;
  /** Where the chosen provider's text model is saved. */
  modelPath: string;
  keySaved: boolean;
  keyFromEnv: boolean;
  /** A key is saved, typed, in the environment — or the provider needs none. */
  keyAvailable: boolean;
  /** OpenAI always has a model (its default); every other provider needs one picked. */
  modelChosen: boolean;
  /** What the server calls authoring-ready: a key and a model. */
  configured: boolean;
  /** The OpenAI key images need, whatever the text provider is. */
  imageKeyAvailable: boolean;
};

/**
 * The AI tab's own reading of "is AI ready", from the admin payload: the
 * chosen provider's key (saved, typed or in `.env`) and model. The header
 * badge and the Settings nav both read it, so they agree with each other and
 * with `isAIAuthoringTextReady` on the server.
 */
export function aiProviderStatus(settings: AiStatusSettings): AiProviderStatus {
  const ai = settings.aiAuthoring;
  const provider: AIProviderId = isAIProviderId(ai?.provider)
    ? ai.provider
    : "openai";
  const def = getAIProvider(provider);
  const envSources = settings._meta?.envSources?.ai;
  const saved = (path: string) =>
    Boolean(settings._meta?.credentials?.[path]?.set);

  const openAIKeyAvailable =
    saved("aiAuthoring.apiKey") ||
    Boolean(envSources?.apiKey) ||
    Boolean(ai?.apiKey?.trim());

  if (provider === "openai") {
    return {
      provider,
      keyPath: "aiAuthoring.apiKey",
      modelPath: "aiAuthoring.textModel",
      keySaved: saved("aiAuthoring.apiKey"),
      keyFromEnv: Boolean(envSources?.apiKey),
      keyAvailable: openAIKeyAvailable,
      modelChosen: true,
      configured: openAIKeyAvailable,
      imageKeyAvailable: openAIKeyAvailable,
    };
  }

  const keyPath = `aiAuthoring.providers.${provider}.apiKey`;
  const keySaved = saved(keyPath);
  const keyFromEnv = Boolean(envSources?.providers?.[provider]?.apiKey);
  const keyAvailable =
    keySaved ||
    keyFromEnv ||
    Boolean(ai?.providers?.[provider]?.apiKey?.trim()) ||
    !def.keyRequired;
  const modelChosen = Boolean(ai?.providers?.[provider]?.textModel?.trim());
  return {
    provider,
    keyPath,
    modelPath: `aiAuthoring.providers.${provider}.textModel`,
    keySaved,
    keyFromEnv,
    keyAvailable,
    modelChosen,
    configured: keyAvailable && modelChosen,
    imageKeyAvailable: openAIKeyAvailable,
  };
}
