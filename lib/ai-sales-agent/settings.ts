import type {
  IAISalesAgentProviderModel,
  IAISalesAgentSettings,
} from "@/models/settings.model";
import {
  getAIProvider,
  isValidModelId,
  mapKeyedProviders,
  type AIKeyedProviderId,
} from "@/lib/ai/providers";
import {
  isAISalesAgentTextReady,
  resolveAITextRuntime,
  type AITextSettingsLike,
} from "@/lib/ai/text-runtime";
import {
  AI_SALES_AGENT_REASONING_EFFORTS,
  AI_SALES_AGENT_TONES,
  DEFAULT_AI_SALES_AGENT_MODEL,
  type AISalesAgentReasoningEffort,
  type AISalesAgentTone,
} from "./models";
import type { PublicAISalesAgentConfig } from "./types";
import { widgetColor } from "@/lib/theme-colors/theme-refs";

export const DEFAULT_AI_SALES_AGENT_SETTINGS: IAISalesAgentSettings = {
  enabled: false,
  model: DEFAULT_AI_SALES_AGENT_MODEL,
  temperature: 0.3,
  reasoningEffort: "minimal",
  providerModels: mapKeyedProviders<IAISalesAgentProviderModel>(() => ({
    model: "",
    reasoningEffort: "",
  })),
  maxRecommendations: 4,
  monthlyTokenBudget: 0,
  agentName: "Sales AI",
  greeting:
    "Hi! I can help you find products, compare options, add items to your cart, and check order status.",
  tone: "friendly",
  instructions: "",
  escalationMessage:
    "I can connect you with the store team for anything that needs a human review.",
  widget: {
    position: "bottom-right",
    // The theme's own primary, so a new store's chat matches its brand;
    // a solid fill (both stops) keeps the accent for promo labels only.
    primaryColor: "var(--theme-primary)",
    accentColor: "var(--theme-primary)",
    avatarUrl: "",
    footerText: "Powered by AI",
    headerTitle: "",
    width: 400,
    height: 680,
    showFooterText: true,
  },
  capabilities: {
    productQA: true,
    recommendations: true,
    cartActions: true,
    checkoutHandoff: true,
    orderStatus: true,
  },
  faq: [],
};

const REASONING_SET = new Set<string>(AI_SALES_AGENT_REASONING_EFFORTS);
const TONE_SET = new Set<string>(AI_SALES_AGENT_TONES);

function toPlain<T>(value: T): Partial<IAISalesAgentSettings> {
  if (!value || typeof value !== "object") return {};
  const maybeDoc = value as { toObject?: () => unknown };
  if (typeof maybeDoc.toObject === "function") {
    const obj = maybeDoc.toObject();
    return obj && typeof obj === "object"
      ? (obj as Partial<IAISalesAgentSettings>)
      : {};
  }
  return value as Partial<IAISalesAgentSettings>;
}

/**
 * One entry per keyed provider, whatever the DB holds: an unknown provider id
 * is dropped, a malformed model reads as "" (the provider's text model), and
 * an effort the provider does not list reads as "" (send none).
 */
function normalizeProviderModels(
  value: unknown,
): Record<AIKeyedProviderId, IAISalesAgentProviderModel> {
  const incoming = toPlain(value) as Record<string, unknown>;
  return mapKeyedProviders<IAISalesAgentProviderModel>((id) => {
    const entry = toPlain(incoming[id]) as Record<string, unknown>;
    const model = typeof entry.model === "string" ? entry.model.trim() : "";
    const effort = entry.reasoningEffort;
    return {
      model: isValidModelId(model) ? model : "",
      reasoningEffort:
        typeof effort === "string" &&
        (getAIProvider(id).reasoningEfforts as readonly string[]).includes(effort)
          ? (effort as IAISalesAgentProviderModel["reasoningEffort"])
          : "",
    };
  });
}

export function normalizeAISalesAgentSettings(
  value: Partial<IAISalesAgentSettings> | null | undefined,
): IAISalesAgentSettings {
  const incoming = toPlain(value);
  const widgetIncoming = toPlain(incoming.widget);
  const capabilitiesIncoming = toPlain(incoming.capabilities);
  const faqIncoming = Array.isArray(incoming.faq)
    ? (incoming.faq as unknown[])
        .map((entry) => toPlain(entry) as Record<string, unknown>)
        .filter((entry) => {
          const question = entry.question;
          const answer = entry.answer;
          return (
            typeof question === "string" &&
            typeof answer === "string" &&
            question.trim().length > 0 &&
            answer.trim().length > 0
          );
        })
        .map((entry) => ({
          question: String(entry.question).trim(),
          answer: String(entry.answer).trim(),
          tags: Array.isArray(entry.tags)
            ? (entry.tags as unknown[])
                .filter((tag): tag is string => typeof tag === "string")
                .map((tag) => tag.trim())
                .filter(Boolean)
            : [],
        }))
    : undefined;
  const model =
    typeof incoming.model === "string" && isValidModelId(incoming.model.trim())
      ? incoming.model.trim()
      : DEFAULT_AI_SALES_AGENT_SETTINGS.model;
  const reasoningEffort =
    typeof incoming.reasoningEffort === "string" &&
    REASONING_SET.has(incoming.reasoningEffort)
      ? (incoming.reasoningEffort as AISalesAgentReasoningEffort)
      : DEFAULT_AI_SALES_AGENT_SETTINGS.reasoningEffort;
  const tone =
    typeof incoming.tone === "string" && TONE_SET.has(incoming.tone)
      ? (incoming.tone as AISalesAgentTone)
      : DEFAULT_AI_SALES_AGENT_SETTINGS.tone;
  // A whole number of tokens; anything else — negative, fractional, absent —
  // is "no budget", never a budget of zero that would silence the assistant.
  const budget = Number(incoming.monthlyTokenBudget);
  const monthlyTokenBudget =
    Number.isFinite(budget) && budget > 0 ? Math.floor(budget) : 0;

  return {
    ...DEFAULT_AI_SALES_AGENT_SETTINGS,
    ...incoming,
    model,
    reasoningEffort,
    providerModels: normalizeProviderModels(incoming.providerModels),
    tone,
    monthlyTokenBudget,
    widget: {
      ...DEFAULT_AI_SALES_AGENT_SETTINGS.widget,
      ...widgetIncoming,
      // Painted into inline styles: only a colour or a theme reference.
      primaryColor: widgetColor(
        (widgetIncoming as Record<string, unknown>).primaryColor,
        DEFAULT_AI_SALES_AGENT_SETTINGS.widget.primaryColor,
      ),
      accentColor: widgetColor(
        (widgetIncoming as Record<string, unknown>).accentColor,
        DEFAULT_AI_SALES_AGENT_SETTINGS.widget.accentColor,
      ),
    },
    capabilities: {
      ...DEFAULT_AI_SALES_AGENT_SETTINGS.capabilities,
      ...capabilitiesIncoming,
    },
    faq: faqIncoming ?? DEFAULT_AI_SALES_AGENT_SETTINGS.faq,
  };
}

/**
 * Whether the Sales Agent can reach a model: the text provider chosen in
 * Settings → AI has a key and, off OpenAI, a model — the agent's own pick or
 * the provider's text model. Pass `settings.aiAuthoring` so a key saved in
 * Settings → AI counts; without it only the OpenAI env fallback is seen.
 */
export function isAITextConfigured(
  aiAuthoring?: AITextSettingsLike | null,
  aiSalesAgent?: Partial<Pick<IAISalesAgentSettings, "providerModels">> | null,
) {
  return isAISalesAgentTextReady(resolveAITextRuntime(aiAuthoring), aiSalesAgent);
}

export function toPublicAISalesAgentConfig(
  settings: IAISalesAgentSettings,
  options?: { faviconUrl?: string; aiAuthoring?: AITextSettingsLike | null },
): PublicAISalesAgentConfig {
  const configured = isAITextConfigured(options?.aiAuthoring, settings);
  return {
    enabled: Boolean(settings.enabled && configured),
    configured,
    agentName: settings.agentName,
    greeting: settings.greeting,
    widget: settings.widget,
    capabilities: settings.capabilities,
    faviconUrl: options?.faviconUrl?.trim() || undefined,
  };
}
