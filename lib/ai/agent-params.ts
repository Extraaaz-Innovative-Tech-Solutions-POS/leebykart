/**
 * The model, reasoning and temperature the Sales Agent sends, per provider.
 *
 * OpenAI keeps the parameters it has always had: `aiSalesAgent.model`, with
 * `reasoning.effort` for a reasoning model and `temperature` otherwise. Every
 * other provider reads `aiSalesAgent.providerModels.<id>` and sends an effort
 * only when one is chosen and the provider lists it — a parameter a provider
 * does not know is a 400, and the customer's chat would fall back to the
 * catalogue for it.
 */

import type { IAISalesAgentSettings } from "@/models/settings.model";
import {
  getAIProvider,
  openAIEffortFor,
  type AIReasoningEffort,
} from "./providers";
import { salesAgentProviderModel, type AITextRuntime } from "./text-runtime";

export type AgentModelSettings = Pick<
  IAISalesAgentSettings,
  "model" | "temperature" | "reasoningEffort"
> &
  Partial<Pick<IAISalesAgentSettings, "providerModels">>;

export type AgentModelParams = {
  model: string;
  reasoning?: { effort: AIReasoningEffort };
  temperature?: number;
};

/** The model id the agent talks to. */
export function resolveAgentModel(
  runtime: AITextRuntime,
  settings: AgentModelSettings,
): string {
  return runtime.provider === "openai"
    ? settings.model
    : salesAgentProviderModel(runtime, settings);
}

export function buildAgentModelParams(
  runtime: AITextRuntime,
  settings: AgentModelSettings,
): AgentModelParams {
  const model = resolveAgentModel(runtime, settings);

  if (runtime.provider === "openai") {
    const effort = openAIEffortFor(model, settings.reasoningEffort);
    return effort
      ? { model, reasoning: { effort } }
      : { model, temperature: settings.temperature };
  }

  const def = getAIProvider(runtime.provider);
  const effort = settings.providerModels?.[runtime.provider]?.reasoningEffort;
  if (effort && def.reasoningEfforts.includes(effort)) {
    return { model, reasoning: { effort } };
  }
  return def.temperature ? { model, temperature: settings.temperature } : { model };
}
