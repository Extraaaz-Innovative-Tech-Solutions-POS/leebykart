import type { ImageSet } from "@/contracts/mobile/shop/v1/common";
import { cn } from "@/lib/utils";
import { AppImage } from "./app-image";
import { AppText } from "./text";

/** The app's chip kinds (src/components/ui/chip.tsx) that Home draws. */
const KINDS = {
  picture: { box: "min-h-9 gap-2 rounded-full ps-0.5 pe-3.5", off: "bg-(--ap-surface)" },
  filter: { box: "min-h-7 rounded-full px-4", off: "bg-(--ap-field)" },
} as const;

interface ChipProps {
  label: string;
  kind?: keyof typeof KINDS;
  selected?: boolean;
  image?: ImageSet;
  /** Near-black with light words in both themes: the first of a row of picture chips. */
  ink?: boolean;
}

export function Chip({ label, kind = "filter", selected = false, image, ink = false }: ChipProps) {
  const styles = KINDS[kind];

  return (
    <div
      className={cn(
        "flex shrink-0 flex-row items-center justify-center self-start",
        styles.box,
        selected
          ? "border border-(--ap-primary) bg-(--ap-primary)"
          : ink
            ? "border border-(--ap-scrim) bg-(--ap-scrim)"
            : styles.off,
      )}
    >
      {kind === "picture" ? (
        <AppImage image={image} size="thumb" className="size-8 rounded-full bg-(--ap-surface-alt)" />
      ) : null}
      <AppText
        variant="chip"
        lines={1}
        className={selected ? "text-(--ap-primary-foreground)" : ink ? "text-(--ap-on-scrim)" : undefined}
      >
        {label}
      </AppText>
    </div>
  );
}
