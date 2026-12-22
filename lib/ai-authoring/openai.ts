import OpenAI from "openai";
import { createAITextClient, type AITextClient } from "@/lib/ai/client";
import { resolveAITextRuntime, type AITextRuntime } from "@/lib/ai/text-runtime";

type OpenAIMessageContent = {
  text?: string;
};

type OpenAIMessageItem = {
  type?: string;
  content?: OpenAIMessageContent[];
};

type OpenAIResponseLike = {
  output_text?: string;
  output?: OpenAIMessageItem[];
};

/**
 * Build the OpenAI client from a resolved key (Settings → AI, DB wins with
 * OPENAI_API_KEY env fallback). Images only: they always use OpenAI, whatever
 * the text provider is. Callers that already ran the authoring gate pass the
 * runtime's `imageApiKey`; the env-only default keeps older paths working.
 */
export function createAIAuthoringOpenAIClient(resolvedApiKey?: string): OpenAI {
  const apiKey = resolvedApiKey?.trim() || process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new Error("OpenAI API key is not configured");
  return new OpenAI({ apiKey });
}

/**
 * The text client for the provider chosen in Settings → AI — OpenAI or any
 * other, each with its own key and base URL. Every text feature (content,
 * streaming, alt text, the hero brief) builds its client here.
 */
export function createAIAuthoringTextClient(text: AITextRuntime): AITextClient {
  return createAITextClient(text);
}

/**
 * A runtime's text provider, or — for a caller outside a route that passed
 * none — the OpenAI env key and model, as before there was a provider to
 * choose.
 */
export function authoringTextRuntime(runtime: { text?: AITextRuntime }): AITextRuntime {
  return runtime.text ?? resolveAITextRuntime();
}

export function extractOutputText(response: unknown): string {
  const candidate = response as OpenAIResponseLike;
  if (typeof candidate?.output_text === "string" && candidate.output_text.trim()) {
    return candidate.output_text.trim();
  }

  const chunks: string[] = [];
  for (const item of candidate?.output || []) {
    if (item?.type !== "message") continue;
    for (const content of item.content || []) {
      if (typeof content?.text === "string") chunks.push(content.text);
    }
  }

  return chunks.join("\n").trim();
}
