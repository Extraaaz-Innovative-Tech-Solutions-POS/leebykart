import type { HeadingBlock } from "@/contracts/mobile/shop/v1/home";
import { AppText, type TextVariant } from "../text";

const SIZES = {
  SMALL: "heading",
  MEDIUM: "title-large",
  LARGE: "display",
} as const satisfies Record<HeadingBlock["size"], TextVariant>;

// The box's alignment places the text, so START and END follow the language's direction.
const ALIGN = {
  START: "items-start",
  CENTER: "items-center",
  END: "items-end",
} as const satisfies Record<HeadingBlock["align"], string>;

/** A heading of its own; `accent` continues it in the accent colour, at the same size. */
export function Heading({ block }: { block: HeadingBlock }) {
  const variant = SIZES[block.size];

  return (
    <div className={`flex flex-col px-4 ${ALIGN[block.align]}`}>
      <AppText variant={variant} role="heading" className={block.align === "CENTER" ? "text-center" : undefined}>
        {block.title}
        {block.accent ? (
          <AppText as="span" variant={variant} className="text-(--ap-accent)">
            {` ${block.accent}`}
          </AppText>
        ) : null}
      </AppText>
    </div>
  );
}
