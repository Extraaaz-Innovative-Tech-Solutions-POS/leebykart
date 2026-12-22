import type {
  IAIAuthoringSettings,
  IAIProviderSettings,
} from "@/models/settings.model";
import { resolveOpenAICredentials } from "@/lib/settings/credentials";
import {
  isAIProviderId,
  isValidModelId,
  mapKeyedProviders,
  type AIKeyedProviderId,
} from "@/lib/ai/providers";
import { resolveAITextRuntime, type AITextRuntime } from "@/lib/ai/text-runtime";

const AI_AUTHORING_IMAGE_MODEL_IDS = [
  "gpt-image-1",
  "gpt-image-1-mini",
] as const;

const DEFAULT_AI_AUTHORING_IMAGE_MODEL = "gpt-image-1";

export const DEFAULT_AI_AUTHORING_SETTINGS: IAIAuthoringSettings = {
  enabled: true,
  provider: "openai",
  textModel: "",
  providers: mapKeyedProviders<IAIProviderSettings>((id) =>
    id === "ollama" ? { textModel: "", baseUrl: "" } : { textModel: "" },
  ),
  imageModel: "",
  surfaces: {
    products: true,
    categories: true,
    collections: true,
    brands: true,
    blogPosts: true,
    contentPages: true,
    reviews: true,
    heroBanner: true,
  },
  imageDefaults: { size: "auto", quality: "high" },
  brandVoice: { tone: "", instructions: "", imageStyle: "" },
  brandKit: { primaryColor: "", secondaryColor: "", logoUrl: "" },
  access: { staffEnabled: true, vendorsEnabled: true },
  limits: { textPerUserPerDay: 0, imagePerUserPerDay: 0 },
};

function toPlain(value: unknown): Partial<IAIAuthoringSettings> {
  if (!value || typeof value !== "object") return {};
  const maybeDoc = value as { toObject?: () => unknown };
  if (typeof maybeDoc.toObject === "function") {
    const obj = maybeDoc.toObject();
    return obj && typeof obj === "object"
      ? (obj as Partial<IAIAuthoringSettings>)
      : {};
  }
  return value as Partial<IAIAuthoringSettings>;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function cappedCount(value: unknown, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(Math.round(parsed), 100000);
}

/** Normalize a stored color to a lowercase #rrggbb hex, or "" if invalid. */
function normalizeHexColor(value: unknown): string {
  if (typeof value !== "string") return "";
  const hex = value.trim().replace(/^#/, "");
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((c) => c + c)
          .join("")
      : hex;
  return /^[0-9a-fA-F]{6}$/.test(full) ? `#${full.toLowerCase()}` : "";
}

/** A trimmed model id, or "" when it is not one (`isValidModelId`). */
function modelId(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return isValidModelId(trimmed) ? trimmed : "";
}

/** A stored key verbatim, or nothing when it is blank. */
function storedKey(value: unknown): { apiKey?: string } {
  return typeof value === "string" && value.trim() ? { apiKey: value } : {};
}

/** Every keyed provider's key and text model, whatever the DB holds. */
function normalizeProviders(
  value: unknown,
): Record<AIKeyedProviderId, IAIProviderSettings> {
  const incoming = toPlain(value) as Record<string, unknown>;
  return mapKeyedProviders((id) => {
    const entry = toPlain(incoming[id]) as Record<string, unknown>;
    return {
      ...storedKey(entry.apiKey),
      textModel: modelId(entry.textModel),
      // Kept as stored: the save checked it and the client checks it again.
      ...(id === "ollama"
        ? {
            baseUrl:
              typeof entry.baseUrl === "string" ? entry.baseUrl.trim().slice(0, 2048) : "",
          }
        : {}),
    };
  });
}

/**
 * Fill gaps and drop unknown enum values so the rest of the code can rely on
 * a complete, well-typed settings object regardless of what the DB holds.
 * Mirrors the aiSalesAgent settings normalizer.
 */
export function normalizeAIAuthoringSettings(
  raw: unknown,
): IAIAuthoringSettings {
  const value = toPlain(raw);
  const defaults = DEFAULT_AI_AUTHORING_SETTINGS;

  // Any well-formed id: OpenAI ships models faster than a whitelist.
  const textModel = modelId(value.textModel);
  const imageModel = (
    AI_AUTHORING_IMAGE_MODEL_IDS as readonly string[]
  ).includes(value.imageModel as string)
    ? (value.imageModel as string)
    : "";

  const surfaces: Partial<IAIAuthoringSettings["surfaces"]> =
    value.surfaces || {};
  const imageDefaults: Partial<IAIAuthoringSettings["imageDefaults"]> =
    value.imageDefaults || {};
  const brandVoice: Partial<IAIAuthoringSettings["brandVoice"]> =
    value.brandVoice || {};
  const brandKit: Partial<IAIAuthoringSettings["brandKit"]> =
    value.brandKit || {};
  const access: Partial<IAIAuthoringSettings["access"]> = value.access || {};
  const limits: Partial<IAIAuthoringSettings["limits"]> = value.limits || {};

  return {
    enabled: bool(value.enabled, defaults.enabled),
    provider: isAIProviderId(value.provider) ? value.provider : defaults.provider,
    ...storedKey(value.apiKey),
    textModel,
    providers: normalizeProviders(value.providers),
    imageModel,
    surfaces: {
      products: bool(surfaces.products, true),
      categories: bool(surfaces.categories, true),
      collections: bool(surfaces.collections, true),
      brands: bool(surfaces.brands, true),
      blogPosts: bool(surfaces.blogPosts, true),
      contentPages: bool(surfaces.contentPages, true),
      reviews: bool(surfaces.reviews, true),
      heroBanner: bool(surfaces.heroBanner, true),
    },
    imageDefaults: {
      size: ["auto", "1024x1024", "1024x1536", "1536x1024"].includes(
        imageDefaults.size as string,
      )
        ? (imageDefaults.size as IAIAuthoringSettings["imageDefaults"]["size"])
        : defaults.imageDefaults.size,
      quality: ["auto", "medium", "high"].includes(
        imageDefaults.quality as string,
      )
        ? (imageDefaults.quality as IAIAuthoringSettings["imageDefaults"]["quality"])
        : defaults.imageDefaults.quality,
    },
    brandVoice: {
      tone: ["friendly", "professional", "luxury", "playful", "supportive"].includes(
        brandVoice.tone as string,
      )
        ? (brandVoice.tone as string)
        : "",
      instructions:
        typeof brandVoice.instructions === "string"
          ? brandVoice.instructions.slice(0, 2000)
          : "",
      imageStyle:
        typeof brandVoice.imageStyle === "string"
          ? brandVoice.imageStyle.slice(0, 1000)
          : "",
    },
    brandKit: {
      primaryColor: normalizeHexColor(brandKit.primaryColor),
      secondaryColor: normalizeHexColor(brandKit.secondaryColor),
      logoUrl:
        typeof brandKit.logoUrl === "string"
          ? brandKit.logoUrl.slice(0, 2048)
          : "",
    },
    access: {
      staffEnabled: bool(access.staffEnabled, true),
      vendorsEnabled: bool(access.vendorsEnabled, true),
    },
    limits: {
      textPerUserPerDay: cappedCount(limits.textPerUserPerDay, 0),
      imagePerUserPerDay: cappedCount(limits.imagePerUserPerDay, 0),
    },
  };
}

/** The configured brand palette as a compact, gap-free hex list. */
export function brandColorsOf(settings: IAIAuthoringSettings): string[] {
  return [
    settings.brandKit.primaryColor,
    settings.brandKit.secondaryColor,
  ].filter(Boolean);
}

export type ResolvedAIAuthoringConfig = {
  settings: IAIAuthoringSettings;
  /** The text provider, its key and model (lib/ai/text-runtime.ts). */
  text: AITextRuntime;
  /** The OpenAI key images use, whatever the text provider: DB, then OPENAI_API_KEY. */
  imageApiKey?: string;
  /** `text.textModel`, kept beside imageModel for the routes that pass both. */
  textModel: string;
  imageModel: string;
};

/**
 * Resolve the effective runtime config from a stored settings block: the
 * text provider with its own key and model, and the OpenAI key and image
 * model images always use, with their env fallbacks
 * (OPENAI_AUTHORING_TEXT_MODEL / OPENAI_AUTHORING_IMAGE_MODEL) applied.
 */
export function resolveAIAuthoringConfig(
  raw: unknown,
): ResolvedAIAuthoringConfig {
  const settings = normalizeAIAuthoringSettings(raw);
  const text = resolveAITextRuntime(settings);
  const imageApiKey = resolveOpenAICredentials(settings).apiKey;
  return {
    settings,
    text,
    ...(imageApiKey ? { imageApiKey } : {}),
    textModel: text.textModel,
    imageModel:
      settings.imageModel ||
      process.env.OPENAI_AUTHORING_IMAGE_MODEL?.trim() ||
      DEFAULT_AI_AUTHORING_IMAGE_MODEL,
  };
}
