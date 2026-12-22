import type { ReactNode } from "react";
import type { Slide as SlideData } from "@/contracts/mobile/shop/v1/home";
import { cn } from "@/lib/utils";
import { PHONE_WIDTH } from "./layout";
import { Slide } from "./slide";

/** The gap between slides, and how much of each neighbour shows at the sides. */
const GAP = 12;
const PEEK = 24;
/** A slide off the middle shrinks and dims, so the one in view stands forward. */
const SIDE_SCALE = 0.92;
const SIDE_OPACITY = 0.7;
/** A shrunken neighbour moves in by what it lost, so its near edge stays one gap away. */
const INWARD = `${((1 - SIDE_SCALE) / 2) * 100}%`;

/**
 * The store's hero as the app's endless carousel draws it at rest: the first
 * slide in the middle, the last slide peeking at the start and the second at
 * the end, smaller and dimmer, and the page dots under it.
 */
export function HeroCarousel({ slides, aspectRatio }: { slides: SlideData[]; aspectRatio: number }) {
  const [first] = slides;
  if (!first) return null;
  const count = slides.length;
  const looping = count > 1;
  const inset = PEEK + GAP;
  const width = PHONE_WIDTH - inset * 2;
  const before = slides[count - 1];
  const after = slides[1];

  return (
    <div className="flex flex-col gap-2.5">
      <div className="overflow-hidden" style={{ paddingInline: inset }}>
        <div className="relative" style={{ aspectRatio }}>
          {looping && before ? (
            <Neighbour side="before">
              <Slide slide={before} width={width} className="size-full" />
            </Neighbour>
          ) : null}
          <Slide slide={first} width={width} className="absolute inset-0" />
          {looping && after ? (
            <Neighbour side="after">
              <Slide slide={after} width={width} className="size-full" />
            </Neighbour>
          ) : null}
        </div>
      </div>
      {looping ? <Dots count={count} /> : null}
    </div>
  );
}

function Neighbour({ side, children }: { side: "before" | "after"; children: ReactNode }) {
  return (
    <div
      aria-hidden
      className="absolute inset-y-0 w-full"
      style={{
        ...(side === "before" ? { right: `calc(100% + ${GAP}px)` } : { left: `calc(100% + ${GAP}px)` }),
        opacity: SIDE_OPACITY,
        transform: `translateX(${side === "before" ? "" : "-"}${INWARD}) scale(${SIDE_SCALE})`,
      }}
    >
      {children}
    </div>
  );
}

/** The page dots: the first slide's dot is the pill. */
function Dots({ count }: { count: number }) {
  return (
    <div aria-hidden className="flex flex-row items-center self-center gap-1.5">
      {Array.from({ length: count }, (_, dot) => (
        <div
          key={dot}
          className={cn("relative h-1.5 overflow-hidden rounded-full bg-(--ap-border)", dot === 0 ? "w-[18px]" : "w-1.5")}
        >
          {dot === 0 ? <div className="absolute inset-0 rounded-full bg-(--ap-foreground)" /> : null}
        </div>
      ))}
    </div>
  );
}
