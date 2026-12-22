import { cn } from "@/lib/utils";
import { AppText } from "./text";

/** The app's button variants (src/components/ui/button.tsx) that Home draws. */
const VARIANTS = {
  primary: { box: "bg-(--ap-primary)", label: "text-(--ap-primary-foreground)" },
  outline: {
    box: "border-[1.5px] border-(--ap-accent) bg-transparent",
    label: "text-(--ap-accent)",
  },
} as const;

const SIZES = {
  md: { box: "min-h-12 px-6 py-3", label: "label" },
  sm: { box: "min-h-8 px-4 py-1.5", label: "chip" },
} as const;

interface ButtonProps {
  label: string;
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
  className?: string;
}

/** A full pill. It does nothing in the preview: there is nowhere to go. */
export function Button({ label, variant = "primary", size = "md", className }: ButtonProps) {
  const styles = VARIANTS[variant];
  const dimensions = SIZES[size];

  return (
    <div
      className={cn(
        "flex flex-row items-center justify-center gap-2 rounded-full",
        dimensions.box,
        styles.box,
        className,
      )}
    >
      <div className="flex min-w-0 shrink flex-row items-center gap-2">
        <AppText variant={dimensions.label} lines={1} className={cn(styles.label, "shrink text-center")}>
          {label}
        </AppText>
      </div>
    </div>
  );
}
