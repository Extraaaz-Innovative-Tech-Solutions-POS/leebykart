"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  BookOpen,
  CheckCircle2,
  Loader2,
  Plug,
  TriangleAlert,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { ColorSwatchPicker } from "@/components/admin/color-swatch-picker";
import { NumberInput } from "@/components/ui/number-input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  SetupGuide,
  SetupGuideCaution,
  SetupGuideFooter,
  SetupGuideSection,
  SetupGuideSteps,
} from "@/components/admin/setup-guide";
import { cn } from "@/lib/utils";
import {
  AI_PROVIDER_IDS,
  OLLAMA_DEFAULT_BASE_URL,
  getAIProvider,
  type AIProviderBadge,
  type AIProviderId,
} from "@/lib/ai/providers";
import type { Settings } from "@/components/admin/settings/types";
import { SecretInput } from "@/components/admin/settings/fields/secret-input";
import { credentialMeta } from "@/components/admin/settings/fields/use-credential-meta";
import { EnvSourceHint } from "@/components/admin/settings/fields/env-source-hint";
import { aiProviderStatus } from "@/components/admin/settings/ai-provider-status";
import { SettingsTabHeader } from "./settings-tab-header";
import { StickySaveFooter } from "./sticky-save-footer";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";

type AiAuthoringSettings = NonNullable<Settings["aiAuthoring"]>;

/** A model's name, and what sets it apart (`admin.settings.ai.modelNotes`). */
type ModelOption = {
  value: string;
  name: string;
  note?: "fastLowCost" | "higherQuality" | "bestQuality" | "lowerCost";
};

/** OpenAI's text models. Every other provider suggests from the registry. */
const TEXT_MODELS: ModelOption[] = [
  { value: "gpt-4.1-mini", name: "GPT-4.1 mini", note: "fastLowCost" },
  { value: "gpt-4.1", name: "GPT-4.1", note: "higherQuality" },
  { value: "gpt-5-mini", name: "GPT-5 mini" },
  { value: "gpt-5", name: "GPT-5", note: "bestQuality" },
];

const IMAGE_MODELS: ModelOption[] = [
  { value: "gpt-image-1", name: "GPT Image 1", note: "bestQuality" },
  { value: "gpt-image-1-mini", name: "GPT Image 1 mini", note: "lowerCost" },
];

/** Sentinel for "inherit env/default" since Select can't hold "". */
const DEFAULT_MODEL_VALUE = "__default__";

/** How each provider's keys begin, as the empty key field's sample. */
const KEY_SAMPLES: Record<AIProviderId, string> = {
  openai: "sk-...",
  openrouter: "sk-or-...",
  xai: "xai-...",
  deepseek: "sk-...",
  gemini: "AIza...",
  // Optional: a local Ollama takes none.
  ollama: "",
};

/** A model id in each provider's own spelling, as the Other field's sample. */
const MODEL_SAMPLES: Record<AIProviderId, string> = {
  openai: "gpt-4.1-nano",
  openrouter: "openai/gpt-4.1-mini",
  xai: "grok-4.7",
  deepseek: "deepseek-flash",
  gemini: "gemini-3.8-flash",
  ollama: "llama3.1:8b",
};

/**
 * Steps in each provider's "Where to get the key" guide
 * (`admin.settings.ai.providers.<id>.guide`), whether it has a caution, and
 * whether the provider carries a standing warning
 * (`admin.settings.ai.providers.<id>.warning`) shown under the picker.
 */
const KEY_GUIDES: Record<
  AIProviderId,
  { steps: number; caution?: boolean; warning?: boolean }
> = {
  openai: { steps: 3 },
  openrouter: { steps: 3, caution: true },
  xai: { steps: 3 },
  deepseek: { steps: 3 },
  gemini: { steps: 3, warning: true },
  ollama: { steps: 3, warning: true },
};

const BADGE_CLASSES: Record<AIProviderBadge, string> = {
  paid: "bg-muted text-muted-foreground",
  free_tier: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  self_hosted: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
};

const SURFACE_KEYS = [
  "products",
  "categories",
  "collections",
  "brands",
  "blogPosts",
  "contentPages",
  "reviews",
  "heroBanner",
] as const;

const TONES = ["friendly", "professional", "luxury", "playful", "supportive"];

/**
 * The chosen provider's text model: its suggestions and whatever the
 * connection test listed, searchable, plus a free field for any other id.
 * OpenAI keeps its "Default" entry, which saves "" (the env/default model).
 * Keyed on the provider, so switching provider starts the field over.
 */
function TextModelField({
  provider,
  value,
  testedModels,
  onChange,
}: {
  provider: AIProviderId;
  value: string;
  testedModels: readonly string[];
  onChange: (model: string) => void;
}) {
  const t = useTranslations();
  const def = getAIProvider(provider);

  const listed =
    provider === "openai"
      ? [
          { value: DEFAULT_MODEL_VALUE, label: t("admin.settings.ai.modelDefault") },
          ...TEXT_MODELS.map((model) => ({
            value: model.value,
            label: model.note
              ? `${model.name} — ${t(`admin.settings.ai.modelNotes.${model.note}`)}`
              : model.name,
          })),
        ]
      : def.suggestedModels.map((id) => ({ value: id, label: id }));
  const known = new Set(listed.map((option) => option.value));
  const options = [
    ...listed,
    ...testedModels
      .filter((id) => !known.has(id))
      .map((id) => ({ value: id, label: id })),
  ];

  const selected = provider === "openai" && !value ? DEFAULT_MODEL_VALUE : value;
  const inList = options.some((option) => option.value === selected);
  // The free field holds what was typed, so typing "gpt-5" on the way to
  // "gpt-5-mini" does not snap the text away into the list.
  const [other, setOther] = useState(inList ? "" : value);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="ai-text-model">{t("admin.settings.ai.textModel")}</Label>
        <SearchableSelect
          id="ai-text-model"
          options={options}
          value={inList && !other ? selected : undefined}
          onValueChange={(next) => {
            setOther("");
            onChange(next === DEFAULT_MODEL_VALUE ? "" : next);
          }}
          placeholder={t("admin.settings.ai.textModelPlaceholder")}
          searchPlaceholder={t("admin.settings.ai.textModelSearch")}
          emptyText={t("admin.settings.ai.textModelEmpty")}
          className="w-full"
        />
        <p className="text-xs text-muted-foreground">
          {t("admin.settings.ai.textModelHint")}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="ai-text-model-other">
          {t("admin.settings.ai.otherModelId")}
        </Label>
        <Input
          id="ai-text-model-other"
          value={other}
          maxLength={128}
          spellCheck={false}
          autoComplete="off"
          placeholder={MODEL_SAMPLES[provider]}
          onChange={(event) => {
            setOther(event.target.value);
            onChange(event.target.value.trim());
          }}
        />
        <p className="text-xs text-muted-foreground">
          {t("admin.settings.ai.otherModelIdHint")}
        </p>
      </div>
      {provider !== "openai" && !value ? (
        <p className="flex items-start gap-1.5 text-xs text-amber-600 md:col-span-2 dark:text-amber-400">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {t("admin.settings.ai.textModelMissing", { provider: def.label })}
        </p>
      ) : null}
    </div>
  );
}

export function AiSettingsTab(props: {
  settings: Settings;
  isSaving: boolean;
  isDirty: boolean;
  updateNestedField: (path: string, value: unknown) => void;
  onSave: () => void | Promise<unknown>;
}) {
  const t = useTranslations();
  const { settings, isSaving, isDirty, updateNestedField, onSave } = props;
  const ai = (settings.aiAuthoring || {}) as Partial<AiAuthoringSettings>;
  const status = aiProviderStatus(settings);
  const { provider } = status;
  const def = getAIProvider(provider);
  const keyMeta = credentialMeta(settings, status.keyPath);
  const openAIKeyMeta = credentialMeta(settings, "aiAuthoring.apiKey");
  const typedKey =
    provider === "openai" ? ai.apiKey : ai.providers?.[provider]?.apiKey;
  const textModel =
    provider === "openai"
      ? ai.textModel || ""
      : ai.providers?.[provider]?.textModel || "";
  const guide = KEY_GUIDES[provider];

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
    modelCount?: number;
    /** The chosen model's own answer — a key that lists models can still fail on one. */
    modelCheck?: { ok: boolean; message: string };
  } | null>(null);
  /** What each provider's last successful test listed, for the model picker. */
  const [testedModels, setTestedModels] = useState<
    Partial<Record<AIProviderId, string[]>>
  >({});

  const tSafe = useFallbackTranslator(t);

  const modelLabel = (model: ModelOption) =>
    model.note
      ? `${model.name} — ${t(`admin.settings.ai.modelNotes.${model.note}`)}`
      : model.name;

  const surfaceLabel = (key: (typeof SURFACE_KEYS)[number]) =>
    tSafe(
      `admin.settings.ai.surfaces.${key}`,
      {
        products: "Products",
        categories: "Categories",
        collections: "Collections",
        brands: "Brands",
        blogPosts: "Blog posts",
        contentPages: "Content pages",
        reviews: "Reviews & replies",
        heroBanner: "Hero banners",
      }[key],
    );

  const chooseProvider = (next: AIProviderId) => {
    if (next === provider) return;
    updateNestedField("aiAuthoring.provider", next);
    setTestResult(null);
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const response = await fetch("/api/admin/settings/test-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          apiKey: typedKey || "",
          // The model on the form gets one tiny request, saved or not.
          model: textModel,
          // Ollama is tested where the form says it is, saved or not.
          ...(provider === "ollama"
            ? { baseUrl: ai.providers?.ollama?.baseUrl || "" }
            : {}),
        }),
      });
      const result = (await response.json()) as {
        success?: boolean;
        message?: string;
        models?: unknown;
        modelCheck?: { ok?: unknown; message?: unknown };
      };
      const modelCheck =
        result.modelCheck && typeof result.modelCheck.message === "string"
          ? { ok: result.modelCheck.ok === true, message: result.modelCheck.message }
          : undefined;
      const models = Array.isArray(result.models)
        ? result.models.filter((id): id is string => typeof id === "string")
        : [];
      if (result.success) {
        setTestedModels((previous) => ({ ...previous, [provider]: models }));
      }
      setTestResult({
        success: Boolean(result.success),
        message:
          result.message ||
          tSafe("admin.settings.ai.testFailed", "Connection test failed"),
        ...(result.success && models.length ? { modelCount: models.length } : {}),
        ...(modelCheck ? { modelCheck } : {}),
      });
    } catch {
      setTestResult({
        success: false,
        message: tSafe("admin.settings.ai.testFailed", "Connection test failed"),
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-4">
      <SettingsTabHeader
        title={tSafe("admin.settings.ai.title", "AI")}
        description={tSafe(
          "admin.settings.ai.description",
          "One place to configure AI Studio content, SEO, and image generation.",
        )}
        meta={
          status.configured ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {tSafe("admin.settings.ai.statusConfigured", "Configured")}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-600 dark:text-amber-400">
              <TriangleAlert className="h-3.5 w-3.5" />
              {tSafe("admin.settings.ai.statusNotConfigured", "Not configured")}
            </span>
          )
        }
      />

      {/* Provider */}
      <Card>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="ai-enabled" className="text-sm font-medium">
                {tSafe("admin.settings.ai.enabled", "Enable AI Studio")}
              </Label>
              <p className="mt-1 text-xs text-muted-foreground">
                {tSafe(
                  "admin.settings.ai.enabledHint",
                  "Turns the AI Studio and every AI button on or off across the dashboard. The AI Sales Agent has its own switch on its own page.",
                )}
              </p>
            </div>
            <Switch
              id="ai-enabled"
              checked={ai.enabled !== false}
              onCheckedChange={(checked) =>
                updateNestedField("aiAuthoring.enabled", checked)
              }
            />
          </div>

          <div className="space-y-2">
            <p id="ai-provider-label" className="text-sm font-medium">
              {t("admin.settings.ai.providerTitle")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("admin.settings.ai.providerHint")}
            </p>
            <div
              role="radiogroup"
              aria-labelledby="ai-provider-label"
              className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
            >
              {AI_PROVIDER_IDS.map((id) => {
                const option = getAIProvider(id);
                const selected = id === provider;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => chooseProvider(id)}
                    className={cn(
                      "flex min-h-11 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                      selected
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "hover:bg-muted/50",
                    )}
                  >
                    <span className="font-medium">{option.label}</span>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                        BADGE_CLASSES[option.badge],
                      )}
                    >
                      {t(`admin.settings.ai.badges.${option.badge}`)}
                    </span>
                  </button>
                );
              })}
            </div>
            {guide.warning ? (
              <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {t(`admin.settings.ai.providers.${provider}.warning`)}
              </p>
            ) : null}
          </div>

          {provider === "ollama" ? (
            <div className="space-y-2">
              <Label htmlFor="ai-ollama-base-url">
                {t("admin.settings.ai.ollamaBaseUrl")}
              </Label>
              <Input
                id="ai-ollama-base-url"
                value={ai.providers?.ollama?.baseUrl || ""}
                maxLength={2048}
                spellCheck={false}
                autoComplete="off"
                placeholder={OLLAMA_DEFAULT_BASE_URL}
                onChange={(event) =>
                  updateNestedField(
                    "aiAuthoring.providers.ollama.baseUrl",
                    event.target.value,
                  )
                }
              />
              <EnvSourceHint
                show={Boolean(settings._meta?.envSources?.ai?.ollamaBaseUrl)}
              />
              <p className="text-xs text-muted-foreground">
                {t("admin.settings.ai.ollamaBaseUrlHint")}
              </p>
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="ai-api-key">
              {t("admin.settings.ai.providerKey", { provider: def.label })}
            </Label>
            <SecretInput
              key={provider}
              id="ai-api-key"
              value={typedKey || ""}
              secretSet={keyMeta.set}
              maskedHint={keyMeta.hint}
              placeholderWhenSet={tSafe(
                "admin.settings.ai.apiKeySetPlaceholder",
                "••••••••  (saved — enter a new key to replace)",
              )}
              placeholderWhenUnset={KEY_SAMPLES[provider]}
              onChange={(value: string) =>
                updateNestedField(status.keyPath, value)
              }
              onClear={() => updateNestedField(status.keyPath, null)}
            />
            <EnvSourceHint show={status.keyFromEnv} />
            <p className="text-xs text-muted-foreground">
              {t("admin.settings.ai.providerKeyHint", { envKey: def.envKey })}
            </p>
            {provider === "ollama" ? (
              <p className="text-xs text-muted-foreground">
                {t("admin.settings.ai.ollamaKeyHint")}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-2"
              disabled={testing}
              onClick={testConnection}
            >
              {testing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plug className="h-4 w-4" />
              )}
              {tSafe("admin.settings.ai.testConnection", "Test Connection")}
            </Button>
            {testResult ? (
              <span
                className={cn(
                  "text-sm",
                  testResult.success
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-destructive",
                )}
              >
                {testResult.message}
                {testResult.modelCount
                  ? ` ${t("admin.settings.ai.testModelsFound", { count: testResult.modelCount })}`
                  : null}
              </span>
            ) : null}
            {testResult?.modelCheck ? (
              <span
                className={cn(
                  "flex basis-full items-start gap-1.5 text-sm",
                  testResult.modelCheck.ok
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-amber-600 dark:text-amber-400",
                )}
              >
                {testResult.modelCheck.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                {testResult.modelCheck.message}
              </span>
            ) : null}
          </div>

          {/*
            Keyed per provider so a switch starts the guide over, and keyed
            apart from TextModelField below: two siblings sharing a key made
            React keep every guide it had shown, stacking one per switch.
          */}
          <SetupGuide
            key={`key-guide-${provider}`}
            defaultOpen={status.keyAvailable ? [] : ["key"]}
          >
            <SetupGuideSection
              value="key"
              icon={BookOpen}
              title={t("admin.settings.ai.keyGuideTitle", { provider: def.label })}
            >
              <SetupGuideSteps
                steps={Array.from({ length: guide.steps }, (_, index) => ({
                  key: `${provider}-${index + 1}`,
                  text: t(`admin.settings.ai.providers.${provider}.guide.step${index + 1}`),
                }))}
              />
              {guide.caution ? (
                <SetupGuideCaution>
                  {t(`admin.settings.ai.providers.${provider}.guide.caution`)}
                </SetupGuideCaution>
              ) : null}
              <SetupGuideFooter
                link={{
                  href: def.keyHelpUrl,
                  label: t(`admin.settings.ai.providers.${provider}.guide.link`),
                }}
              />
            </SetupGuideSection>
          </SetupGuide>

          <TextModelField
            key={`text-model-${provider}`}
            provider={provider}
            value={textModel}
            testedModels={testedModels[provider] ?? []}
            onChange={(model) => updateNestedField(status.modelPath, model)}
          />
        </CardContent>
      </Card>

      {/* Images: always OpenAI */}
      <Card>
        <CardContent className="space-y-4">
          <div>
            <p className="text-sm font-medium">
              {t("admin.settings.ai.imageTitle")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("admin.settings.ai.imageHint")}
            </p>
          </div>
          {provider !== "openai" ? (
            <div className="space-y-2">
              <Label htmlFor="ai-image-api-key">
                {tSafe("admin.settings.ai.apiKey", "OpenAI API key")}
              </Label>
              <SecretInput
                id="ai-image-api-key"
                value={ai.apiKey || ""}
                secretSet={openAIKeyMeta.set}
                maskedHint={openAIKeyMeta.hint}
                placeholderWhenSet={tSafe(
                  "admin.settings.ai.apiKeySetPlaceholder",
                  "••••••••  (saved — enter a new key to replace)",
                )}
                placeholderWhenUnset={KEY_SAMPLES.openai}
                onChange={(value: string) =>
                  updateNestedField("aiAuthoring.apiKey", value)
                }
                onClear={() => updateNestedField("aiAuthoring.apiKey", null)}
              />
              <EnvSourceHint show={Boolean(settings._meta?.envSources?.ai?.apiKey)} />
              <p className="text-xs text-muted-foreground">
                {t("admin.settings.ai.imageKeyHint")}
              </p>
              {!status.imageKeyAvailable ? (
                <p className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                  <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {t("admin.settings.ai.imageKeyMissing", { provider: def.label })}
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2 md:col-span-2">
              <Label>{tSafe("admin.settings.ai.imageModel", "Image model")}</Label>
              <Select
                value={ai.imageModel || DEFAULT_MODEL_VALUE}
                onValueChange={(value) =>
                  updateNestedField(
                    "aiAuthoring.imageModel",
                    value === DEFAULT_MODEL_VALUE ? "" : value,
                  )
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_MODEL_VALUE}>
                    {tSafe(
                      "admin.settings.ai.modelDefault",
                      "Default (gpt-image-1 or environment override)",
                    )}
                  </SelectItem>
                  {IMAGE_MODELS.map((model) => (
                    <SelectItem key={model.value} value={model.value}>
                      {modelLabel(model)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>
                {tSafe("admin.settings.ai.imageSize", "Default image size")}
              </Label>
              <Select
                value={ai.imageDefaults?.size || "auto"}
                onValueChange={(value) =>
                  updateNestedField("aiAuthoring.imageDefaults.size", value)
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["auto", "1024x1024", "1024x1536", "1536x1024"].map((size) => (
                    <SelectItem key={size} value={size}>
                      {size}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>
                {tSafe("admin.settings.ai.imageQuality", "Default image quality")}
              </Label>
              <Select
                value={ai.imageDefaults?.quality || "high"}
                onValueChange={(value) =>
                  updateNestedField("aiAuthoring.imageDefaults.quality", value)
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["auto", "medium", "high"].map((quality) => (
                    <SelectItem key={quality} value={quality}>
                      {quality}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {tSafe(
                  "admin.settings.ai.imageQualityHint",
                  "Higher quality costs more per image.",
                )}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Surfaces */}
      <Card>
        <CardContent className="space-y-3">
          <div>
            <p className="text-sm font-medium">
              {tSafe("admin.settings.ai.surfacesTitle", "Where AI is available")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {tSafe(
                "admin.settings.ai.surfacesHint",
                "Turn AI generation off for specific areas of the dashboard.",
              )}
            </p>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {SURFACE_KEYS.map((key) => (
              <div
                key={key}
                className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2"
              >
                <Label htmlFor={`ai-surface-${key}`} className="text-sm">
                  {surfaceLabel(key)}
                </Label>
                <Switch
                  id={`ai-surface-${key}`}
                  checked={ai.surfaces?.[key] !== false}
                  onCheckedChange={(checked) =>
                    updateNestedField(`aiAuthoring.surfaces.${key}`, checked)
                  }
                />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Brand voice */}
      <Card>
        <CardContent className="space-y-4">
          <div>
            <p className="text-sm font-medium">
              {tSafe("admin.settings.ai.brandVoiceTitle", "Brand voice")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {tSafe(
                "admin.settings.ai.brandVoiceHint",
                "Applied to every AI text generation unless a request overrides it.",
              )}
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label>{tSafe("admin.settings.ai.tone", "Default tone")}</Label>
              <Select
                value={ai.brandVoice?.tone || DEFAULT_MODEL_VALUE}
                onValueChange={(value) =>
                  updateNestedField(
                    "aiAuthoring.brandVoice.tone",
                    value === DEFAULT_MODEL_VALUE ? "" : value,
                  )
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_MODEL_VALUE}>
                    {tSafe("admin.settings.ai.toneNone", "No default tone")}
                  </SelectItem>
                  {TONES.map((tone) => (
                    <SelectItem key={tone} value={tone}>
                      {tone}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="ai-brand-instructions">
                {tSafe(
                  "admin.settings.ai.brandInstructions",
                  "Style guidance (optional)",
                )}
              </Label>
              <Textarea
                id="ai-brand-instructions"
                rows={3}
                maxLength={2000}
                value={ai.brandVoice?.instructions || ""}
                onChange={(event) =>
                  updateNestedField(
                    "aiAuthoring.brandVoice.instructions",
                    event.target.value,
                  )
                }
                placeholder={tSafe(
                  "admin.settings.ai.brandInstructionsPlaceholder",
                  'e.g. "Write for outdoor enthusiasts. Short sentences. Avoid superlatives."',
                )}
              />
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="ai-image-style">
                {tSafe(
                  "admin.settings.ai.imageStyle",
                  "Image style guidance (optional)",
                )}
              </Label>
              <Textarea
                id="ai-image-style"
                rows={2}
                maxLength={1000}
                value={ai.brandVoice?.imageStyle || ""}
                onChange={(event) =>
                  updateNestedField(
                    "aiAuthoring.brandVoice.imageStyle",
                    event.target.value,
                  )
                }
                placeholder={tSafe(
                  "admin.settings.ai.imageStylePlaceholder",
                  'e.g. "Soft natural light, warm neutral palette, minimal props."',
                )}
              />
              <p className="text-xs text-muted-foreground">
                {tSafe(
                  "admin.settings.ai.imageStyleHint",
                  "Applied to generated images (not edits) so product visuals stay on-brand.",
                )}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Brand kit */}
      <Card>
        <CardContent className="space-y-4">
          <div>
            <p className="text-sm font-medium">
              {tSafe("admin.settings.ai.brandKitTitle", "Brand kit")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {tSafe(
                "admin.settings.ai.brandKitHint",
                "Colors and logo used when generating images and exporting social sizes.",
              )}
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {(
              [
                ["primaryColor", "admin.settings.ai.primaryColor", "Primary brand color"],
                ["secondaryColor", "admin.settings.ai.secondaryColor", "Secondary brand color"],
              ] as const
            ).map(([field, key, fallback]) => (
              <div key={field} className="space-y-2">
                <Label htmlFor={`ai-brand-${field}`}>{tSafe(key, fallback)}</Label>
                <div className="flex items-center gap-2">
                  <ColorSwatchPicker
                    ariaLabel={tSafe(key, fallback)}
                    value={ai.brandKit?.[field] || "#000000"}
                    onChange={(hex) =>
                      updateNestedField(`aiAuthoring.brandKit.${field}`, hex)
                    }
                    alpha={false}
                  />
                  <Input
                    id={`ai-brand-${field}`}
                    value={ai.brandKit?.[field] || ""}
                    maxLength={9}
                    placeholder="#000000"
                    onChange={(event) =>
                      updateNestedField(
                        `aiAuthoring.brandKit.${field}`,
                        event.target.value,
                      )
                    }
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="space-y-2">
            <Label htmlFor="ai-brand-logo">
              {tSafe("admin.settings.ai.logoUrl", "Brand logo URL")}
            </Label>
            <Input
              id="ai-brand-logo"
              value={ai.brandKit?.logoUrl || ""}
              placeholder="https://…/logo.png"
              onChange={(event) =>
                updateNestedField(
                  "aiAuthoring.brandKit.logoUrl",
                  event.target.value,
                )
              }
            />
            <p className="text-xs text-muted-foreground">
              {tSafe(
                "admin.settings.ai.logoUrlHint",
                "Upload your logo to the store, then paste its URL here. Used as an optional lockup on social exports.",
              )}
            </p>
            {ai.brandKit?.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={ai.brandKit.logoUrl}
                alt=""
                className="mt-1 h-10 w-auto rounded border bg-muted/30 object-contain p-1"
              />
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Access + limits */}
      <Card>
        <CardContent className="space-y-4">
          <div>
            <p className="text-sm font-medium">
              {tSafe("admin.settings.ai.accessTitle", "Access & daily limits")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {tSafe(
                "admin.settings.ai.accessHint",
                "Limits are per user per day. 0 means unlimited.",
              )}
            </p>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
              <Label htmlFor="ai-access-staff" className="text-sm">
                {tSafe("admin.settings.ai.staffEnabled", "Allow staff accounts")}
              </Label>
              <Switch
                id="ai-access-staff"
                checked={ai.access?.staffEnabled !== false}
                onCheckedChange={(checked) =>
                  updateNestedField("aiAuthoring.access.staffEnabled", checked)
                }
              />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
              <Label htmlFor="ai-access-vendors" className="text-sm">
                {tSafe(
                  "admin.settings.ai.vendorsEnabled",
                  "Allow vendor accounts",
                )}
              </Label>
              <Switch
                id="ai-access-vendors"
                checked={ai.access?.vendorsEnabled !== false}
                onCheckedChange={(checked) =>
                  updateNestedField(
                    "aiAuthoring.access.vendorsEnabled",
                    checked,
                  )
                }
              />
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ai-limit-text">
                {tSafe(
                  "admin.settings.ai.textLimit",
                  "Text generations / user / day",
                )}
              </Label>
              <NumberInput
                id="ai-limit-text"
                min={0}
                max={100000}
                step={1}
                value={ai.limits?.textPerUserPerDay ?? 0}
                whenEmpty={0}
                normalize={Math.trunc}
                onValueChange={(next) =>
                  updateNestedField("aiAuthoring.limits.textPerUserPerDay", next ?? 0)
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ai-limit-image">
                {tSafe(
                  "admin.settings.ai.imageLimit",
                  "Image generations / user / day",
                )}
              </Label>
              <NumberInput
                id="ai-limit-image"
                min={0}
                max={100000}
                step={1}
                value={ai.limits?.imagePerUserPerDay ?? 0}
                whenEmpty={0}
                normalize={Math.trunc}
                onValueChange={(next) =>
                  updateNestedField("aiAuthoring.limits.imagePerUserPerDay", next ?? 0)
                }
              />
              <p className="text-xs text-muted-foreground">
                {tSafe(
                  "admin.settings.ai.imageLimitHint",
                  "Images cost the most — set a cap for shared stores.",
                )}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <StickySaveFooter
        label={tSafe("admin.settings.saveChanges", "Save Changes")}
        isSaving={isSaving}
        isDirty={isDirty}
        onSave={onSave}
      />
    </div>
  );
}
