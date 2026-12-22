import { useId } from "react";
import type { Alignment, HomePaint, MediaFrame, MediaRow, Slide as SlideData } from "@/contracts/mobile/shop/v1/home";
import { cn } from "@/lib/utils";
import { AppImage } from "./app-image";
import { GUTTER_WIDTH } from "./layout";
import { Price } from "./price";
import { AppText } from "./text";

/** A frame the store sent without a shape, alone in its row. */
const FALLBACK_RATIO = 16 / 9;

type SlideContent = Omit<SlideData, "id">;

interface SlideProps {
  slide: SlideContent;
  /**
   * The width the slide is drawn at on the phone. The app measures it to pick
   * how large the copy is; the preview knows it from the layout.
   */
  width: number;
  className?: string;
}

/**
 * One slide, from the back: its paint, its picture, the darkening, then the
 * artwork and the copy where `align` puts them. The parent gives it its size.
 */
export function Slide({ slide, width, className }: SlideProps) {
  return (
    <div className={cn("relative flex flex-col overflow-hidden rounded-[16px] bg-(--ap-surface)", className)}>
      {slide.background ? <Paint paint={slide.background} /> : null}
      {slide.image ? (
        // Cropped to the frame, never stretched: the frame on a phone is not the one the picture was made for.
        <AppImage image={slide.image} size="full" contentFit="cover" className="absolute inset-0 bg-transparent" />
      ) : null}
      {slide.background?.overlay ? (
        <div className="absolute inset-0 bg-(--ap-scrim)" style={{ opacity: slide.background.overlay }} />
      ) : null}
      <SlideBody slide={slide} width={width} />
    </div>
  );
}

const JUSTIFY: Record<Alignment, string> = {
  START: "justify-start",
  CENTER: "justify-center",
  END: "justify-end",
};
const ITEMS: Record<Alignment, string> = {
  START: "items-start",
  CENTER: "items-center",
  END: "items-end",
};

/** How large a slide's copy and artwork are, from the slide's width. */
type SlideSize = "hero" | "banner" | "tile";
const HERO_WIDTH = 260;
const BANNER_WIDTH = 150;

const HEADING: Record<SlideSize, "title-large" | "heading"> = {
  hero: "title-large",
  banner: "title-large",
  tile: "heading",
};

/** The artwork: a layer behind the copy, at the far end when the copy is centred, else beside it. */
function Artwork({ slide, centred, vertical }: { slide: SlideContent; centred: boolean; vertical: Alignment }) {
  if (!slide.artwork) return null;
  const box = centred
    ? cn(
        "absolute inset-x-0 flex flex-col items-center",
        vertical === "END" ? "top-0 h-2/5 justify-start pt-3" : "bottom-0 h-2/5 justify-end",
      )
    : cn(
        "absolute bottom-0 flex h-[76%] w-[58%] flex-col items-center justify-end",
        slide.align?.horizontal === "END" ? "start-0" : "end-0",
      );

  return (
    <div className={cn(box, "pointer-events-none")}>
      <AppImage
        image={slide.artwork}
        size="card"
        contentFit="contain"
        className={cn("bg-transparent", centred ? "h-full w-[90%]" : "size-full")}
      />
    </div>
  );
}

/**
 * A slide's button as the store's slider draws its default: a near-black
 * plate with light text, the second a light plate, and a light ring on a photo.
 */
function SlideButton({
  label,
  second,
  size,
  onPicture,
}: {
  label: string;
  second: boolean;
  size: SlideSize;
  onPicture: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-[14px]",
        size === "hero" ? "min-h-10 px-5" : "min-h-8 px-3",
        onPicture
          ? "border-[1.5px] border-(--ap-on-scrim) bg-transparent"
          : second
            ? "bg-(--ap-on-scrim)"
            : "bg-(--ap-scrim)/90",
      )}
    >
      <AppText
        variant={size === "hero" ? "label" : "chip"}
        lines={1}
        className={second && !onPicture ? "text-(--ap-scrim)" : "text-(--ap-on-scrim)"}
      >
        {label}
      </AppText>
    </div>
  );
}

function SlideBody({ slide, width }: { slide: SlideContent; width: number }) {
  const horizontal = slide.align?.horizontal ?? "START";
  const vertical = slide.align?.vertical ?? "CENTER";
  const centred = horizontal === "CENTER";
  const size: SlideSize = width >= HERO_WIDTH ? "hero" : width >= BANNER_WIDTH ? "banner" : "tile";
  const color = slide.textColor ? { color: slide.textColor } : undefined;
  // The store paints its slides the same in both themes, so copy without a colour of its own takes dark ink.
  const ink = !slide.textColor && (slide.background || slide.image) ? "text-(--ap-scrim)" : undefined;
  const textClass = cn(centred && "text-center", ink);
  // The app's buttons: those with a link of their own or the slide's; one without either still shows alone.
  const linked = [slide.cta, slide.secondaryCta].flatMap((cta) =>
    cta && (cta.href ?? slide.href) ? [{ label: cta.label }] : [],
  );
  const shown = linked.length > 0 ? linked : slide.cta?.label ? [{ label: slide.cta.label }] : [];
  // The description is left out: the heading and button carry the slide.
  const hasCopy = Boolean(slide.tagline || slide.heading || slide.price || shown.length > 0);

  if (!hasCopy && !slide.artwork) return null;

  return (
    <div className="absolute inset-0">
      <Artwork slide={slide} centred={centred} vertical={vertical} />
      {hasCopy ? (
        <div
          className={cn(
            "absolute inset-0 flex flex-col gap-3",
            size === "tile" ? "gap-2 p-3" : "px-5 py-4",
            ITEMS[horizontal],
            size !== "hero" && !centred && slide.artwork ? "justify-between" : JUSTIFY[vertical],
          )}
        >
          {slide.tagline ? (
            <AppText variant="caption" className={textClass} style={color}>
              {slide.tagline}
            </AppText>
          ) : null}
          {slide.heading ? (
            <AppText
              variant={HEADING[size]}
              className={cn(textClass, size === "hero" && "font-medium", !centred && slide.artwork && "max-w-[70%]")}
              style={color}
            >
              {slide.heading}
            </AppText>
          ) : null}
          {slide.price ? <Price price={slide.price} compareAt={slide.compareAtPrice} /> : null}
          {shown.length > 0 ? (
            <div className="flex flex-row flex-wrap gap-2">
              {shown.map((button, index) => (
                <SlideButton
                  key={`${index}-${button.label}`}
                  label={button.label}
                  second={index > 0}
                  size={size}
                  onPicture={Boolean(slide.image) && !slide.background}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The colour or gradient behind a slide. A gradient is drawn in SVG, in the
 * box's own units, as the app's react-native-svg draws it.
 */
export function Paint({ paint }: { paint: HomePaint }) {
  const id = `paint${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const { gradient, color } = paint;

  if (gradient && gradient.stops.length > 0) {
    const radians = (gradient.angle * Math.PI) / 180;
    const dx = Math.sin(radians) / 2;
    const dy = -Math.cos(radians) / 2;
    const stops = gradient.stops.map((stop, index) => (
      <stop key={index} offset={`${stop.at}%`} stopColor={stop.color} />
    ));

    return (
      <svg aria-hidden className="absolute inset-0 size-full" width="100%" height="100%">
        <defs>
          {gradient.kind === "RADIAL" ? (
            <radialGradient id={id} cx="50%" cy="50%" r="71%">
              {stops}
            </radialGradient>
          ) : (
            <linearGradient id={id} x1={0.5 - dx} y1={0.5 - dy} x2={0.5 + dx} y2={0.5 + dy}>
              {stops}
            </linearGradient>
          )}
        </defs>
        <rect width="100%" height="100%" fill={`url(#${id})`} />
      </svg>
    );
  }

  return color ? <div className="absolute inset-0" style={{ backgroundColor: color }} /> : null;
}

/**
 * A frame of slides. One slide fills the frame; more show the first with the
 * page dots. A frame with no slides is a quiet plate, so the grid keeps its shape.
 */
function Carousel({ slides, width, className }: { slides: SlideData[]; width: number; className?: string }) {
  const [first] = slides;

  if (slides.length <= 1) {
    return first ? (
      <Slide slide={first} width={width} className={className} />
    ) : (
      <div className={cn("rounded-[16px] bg-(--ap-surface)", className)} />
    );
  }

  return (
    <div className={cn("relative flex flex-col overflow-hidden rounded-[16px]", className)}>
      {first ? <Slide slide={first} width={width} className="flex-1" /> : null}
      <PageDots count={slides.length} page={0} className="absolute bottom-2 left-1/2 -translate-x-1/2" />
    </div>
  );
}

/** A pill track with a long dot for the slide in view. */
function PageDots({ count, page, className }: { count: number; page: number; className?: string }) {
  return (
    <div
      aria-hidden
      className={cn("flex flex-row items-center gap-1 rounded-full bg-(--ap-surface) px-2 py-1.5", className)}
    >
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          className={cn("h-1.5 rounded-full", index === page ? "w-6 bg-(--ap-primary)" : "w-1.5 bg-(--ap-border)")}
        />
      ))}
    </div>
  );
}

/**
 * A grid of frames as the web lays it out on a phone: one column runs the
 * full width, two share it, and each column stacks its frames.
 */
export function MediaRows({ rows }: { rows: MediaRow[] }) {
  return (
    <div className="flex flex-col gap-3">
      {rows.map((row, rowIndex) => {
        const columns = row.columns.length;
        const shared = columns > 1;
        // Each column's share of the gutter's width, less the gaps between them.
        const width = (GUTTER_WIDTH - 12 * (columns - 1)) / Math.max(columns, 1);
        return (
          <div key={rowIndex} className="flex flex-row gap-3 px-4">
            {row.columns.map((column, columnIndex) => (
              <div key={columnIndex} className="flex min-w-0 flex-1 flex-col gap-3">
                {column.map((frame) => (
                  <Frame key={frame.id} frame={frame} shared={shared} width={width} />
                ))}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Frame({ frame, shared, width }: { frame: MediaFrame; shared: boolean; width: number }) {
  // A frame without a shape is as tall as the column beside it; alone in its row it has none to follow.
  const aspectRatio = frame.aspectRatio ?? (shared ? undefined : FALLBACK_RATIO);

  return (
    <div
      className={cn("flex flex-col", !aspectRatio && "min-h-24 flex-1")}
      style={aspectRatio ? { aspectRatio } : undefined}
    >
      <Carousel slides={frame.slides} width={width} className="flex-1" />
    </div>
  );
}
