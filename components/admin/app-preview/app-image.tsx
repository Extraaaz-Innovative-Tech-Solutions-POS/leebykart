import type { CSSProperties } from "react";
import type { ImageSet } from "@/contracts/mobile/shop/v1/common";
import { cn } from "@/lib/utils";

const FITS = {
  cover: "object-cover",
  contain: "object-contain",
  fill: "object-fill",
} as const;

interface AppImageProps {
  image: ImageSet | undefined;
  /** The rendition the app picks for this place. */
  size: "thumb" | "card" | "full";
  /** The frame's size and shape. */
  className?: string;
  /** Width divided by height, when the frame takes its shape from the API. */
  aspectRatio?: number;
  contentFit?: keyof typeof FITS;
  /** Classes for the picture inside the frame (the product well's inset). */
  imageClassName?: string;
  style?: CSSProperties;
}

/**
 * A store picture as the app's `AppImage` draws it: a frame in the surface
 * colour that holds its shape, and the picture filling it. Every frame on Home
 * is sized from outside or by a ratio, so the picture's own shape never
 * decides it.
 */
export function AppImage({
  image,
  size,
  className,
  aspectRatio,
  contentFit = "cover",
  imageClassName,
  style,
}: AppImageProps) {
  const src = image?.[size];

  return (
    <div
      className={cn("relative overflow-hidden bg-(--ap-surface)", className)}
      style={aspectRatio ? { aspectRatio, ...style } : style}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- any store image host, inside the preview frame
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          className={cn("block size-full", FITS[contentFit], imageClassName)}
        />
      ) : null}
    </div>
  );
}
