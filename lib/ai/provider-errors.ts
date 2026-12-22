import { ServiceUnavailableError } from "@/lib/api/errors";

export const AI_GENERATION_FAILED = "AI generation failed. Please try again.";

/**
 * Run one provider call and keep its failure on the server. The SDK's
 * `APIError` is not an internal error to `handleApiError`, so its message —
 * a provider's billing note, a model id, a quota detail — would otherwise be
 * the route's answer. The real error is logged; the browser gets one
 * sentence.
 */
export async function withProviderErrors<T>(
  label: string,
  call: () => Promise<T>,
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    console.error(`[ai] ${label} failed`, error);
    throw new ServiceUnavailableError(AI_GENERATION_FAILED);
  }
}
