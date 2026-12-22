import { fetchSourceImage } from "@/lib/ai-authoring/media";
import { createAIAuthoringOpenAIClient } from "@/lib/ai-authoring/openai";
import { aiSourceFile } from "@/lib/ai-authoring/source-image";
import { withProviderErrors } from "@/lib/ai/provider-errors";

import { buildHeroBannerVisualPrompt } from "./prompt";
import type { HeroBannerBrief, HeroBannerRequest } from "./types";

type HeroImageResponse = {
  data?: Array<{ b64_json?: string }>;
};

async function ownedSourceFile(sourceUrl: string) {
  const { buffer } = await fetchSourceImage(sourceUrl);
  return aiSourceFile(buffer, "hero-source");
}

export async function generateHeroBannerVisual(
  request: HeroBannerRequest,
  brief: HeroBannerBrief,
  runtime: { imageApiKey?: string; imageModel?: string } = {},
): Promise<Buffer> {
  const client = createAIAuthoringOpenAIClient(runtime.imageApiKey);
  const prompt = buildHeroBannerVisualPrompt(request, brief);
  const common = {
    model:
      runtime.imageModel ||
      process.env.OPENAI_AUTHORING_IMAGE_MODEL ||
      "gpt-image-1",
    prompt,
    size: "1536x1024",
    quality: "high",
    output_format: "png",
    background: "opaque",
  } as const;
  const image =
    request.operation === "edit"
      ? await ownedSourceFile(request.sourceUrl!)
      : undefined;
  const response = (await withProviderErrors("hero banner image", () =>
    image
      ? client.images.edit({ ...common, image } as never)
      : client.images.generate(common as never),
  )) as HeroImageResponse;
  const encoded = response.data?.find((item) => item.b64_json)?.b64_json;
  if (!encoded) {
    throw new Error("AI hero banner response did not include image data");
  }
  return Buffer.from(encoded, "base64");
}
