import type { RichTextBlock } from "@/contracts/mobile/shop/v1/home";
import { RichText as RichTextView } from "../rich-text";
import { AppText } from "../text";

/** The merchant's formatted text, under its heading when it has one. */
export function RichText({ block }: { block: RichTextBlock }) {
  return (
    <div className="flex flex-col gap-3 px-4">
      {block.heading ? (
        <AppText variant="heading" role="heading">
          {block.heading}
        </AppText>
      ) : null}
      <RichTextView html={block.html} />
    </div>
  );
}
