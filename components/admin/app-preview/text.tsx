import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The app's type scale (src/components/ui/text.tsx), with its colours as `--ap` tokens. */
const VARIANTS = {
  display: "text-[26px] leading-[32px] font-bold text-(--ap-foreground)",
  "title-large": "text-[22px] leading-[28px] font-medium text-(--ap-foreground)",
  title: "text-[17px] leading-[22px] font-semibold text-(--ap-foreground)",
  heading: "text-[18px] leading-[24px] font-bold text-(--ap-foreground)",
  subheading: "text-[16px] leading-[22px] font-medium text-(--ap-foreground)",
  body: "text-[15px] leading-[22px] font-normal text-(--ap-foreground)",
  long: "text-[15px] leading-[24px] font-normal text-(--ap-foreground)",
  label: "text-[15px] leading-[20px] font-semibold text-(--ap-foreground)",
  price: "text-[15px] leading-[20px] font-bold text-(--ap-foreground)",
  "price-large": "text-[24px] leading-[30px] font-bold text-(--ap-foreground)",
  code: "text-[24px] leading-[30px] font-normal text-(--ap-foreground)",
  product: "text-[13px] leading-[18px] font-medium text-(--ap-foreground)",
  caption: "text-[12px] leading-[16px] font-normal text-(--ap-muted)",
  chip: "text-[13px] leading-[18px] font-medium text-(--ap-foreground)",
  tab: "text-[12px] leading-[16px] font-semibold text-(--ap-foreground)",
  badge: "text-[10px] leading-[12px] font-bold text-(--ap-foreground)",
} as const;

export type TextVariant = keyof typeof VARIANTS;

// Static class names, so Tailwind sees each one.
const CLAMPS: Record<number, string> = {
  2: "line-clamp-2",
  3: "line-clamp-3",
  6: "line-clamp-6",
};

interface AppTextProps {
  variant?: TextVariant;
  /** The app's `numberOfLines`: one line ends in an ellipsis, more are clamped. */
  lines?: 1 | 2 | 3 | 6;
  /** `span` for text inside text, which flows inline as a nested RN `Text` does. */
  as?: "div" | "span";
  className?: string;
  style?: CSSProperties;
  role?: string;
  children?: ReactNode;
}

/** All text of the phone preview. A `className` passed in wins over the variant's. */
export function AppText({
  variant = "body",
  lines,
  as: Tag = "div",
  className,
  style,
  role,
  children,
}: AppTextProps) {
  return (
    <Tag
      role={role}
      style={style}
      className={cn(
        "text-start",
        // A phone keeps the line breaks in a string and breaks a long word rather than overflow.
        lines === 1 ? "truncate" : "whitespace-pre-wrap break-words",
        lines && lines > 1 ? CLAMPS[lines] : null,
        VARIANTS[variant],
        className,
      )}
    >
      {children}
    </Tag>
  );
}
