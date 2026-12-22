import type { SpacerBlock } from "@/contracts/mobile/shop/v1/home";

/** Empty space between blocks, as tall as the store asks. */
export function Spacer({ block }: { block: SpacerBlock }) {
  return <div style={{ height: Math.max(0, block.height) }} />;
}
