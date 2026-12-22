import "server-only";

import { ValidationError } from "@/lib/api/errors";
import {
  OllamaBaseUrlError,
  assertOllamaHostAllowed,
  normalizeOllamaBaseUrl,
} from "@/lib/ai/ollama-base-url";
import { isPlainObject } from "@/lib/utils";

/**
 * The Settings → AI save's own checks, run on the allow-listed section before
 * it is written. The Ollama base URL is stored normalised (`…/v1`, no
 * trailing slash) or refused with the reason; the client checks it again on
 * every connection, so this is the early, readable answer rather than the
 * only guard.
 */
export async function validateAIAuthoringSettings(
  data: Record<string, unknown>,
): Promise<void> {
  const ollama = isPlainObject(data.providers) ? data.providers.ollama : undefined;
  if (!isPlainObject(ollama) || ollama.baseUrl === undefined) return;

  const raw = ollama.baseUrl;
  if (raw === null || (typeof raw === "string" && !raw.trim())) {
    ollama.baseUrl = "";
    return;
  }
  if (typeof raw !== "string") {
    throw new ValidationError("The Ollama base URL must be text.");
  }
  try {
    const normalized = normalizeOllamaBaseUrl(raw);
    await assertOllamaHostAllowed(normalized);
    ollama.baseUrl = normalized;
  } catch (error) {
    if (error instanceof OllamaBaseUrlError) throw new ValidationError(error.message);
    throw error;
  }
}
