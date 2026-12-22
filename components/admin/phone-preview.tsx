"use client";

import {
  useEffect,
  useRef,
  useState,
  type Key,
  type ReactNode,
  type Ref,
  type SyntheticEvent,
} from "react";
import { cn } from "@/lib/utils";

/** The screen a phone lays its pages out on, in points. */
const SCREEN = { width: 390, height: 844 } as const;

/**
 * How tall the screen is drawn: what the window leaves once the dashboard's
 * header and padding, the page's bar or title, the panel around the phone and
 * the bezel are taken off, so the whole phone shows on a computer's screen
 * without scrolling. It is one figure, for the page with the most above and
 * below its phone, rather than a measure of the page it is on, which would size
 * the phone differently from page to page.
 */
const SCREEN_HEIGHT =
  "clamp(360px, calc(100dvh - var(--dashboard-header-height, 4rem) - 12.5rem), 760px)";

/**
 * A phone, the same size on every screen that shows one. What is in it lays out
 * on the real 390 × 844 screen and is scaled down as one piece, because a
 * narrower screen would reflow it into a layout no shopper's phone shows.
 */
export function PhoneFrame({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const screen = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const element = screen.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      // Zero while the panel is hidden on narrow windows.
      if (element.clientHeight > 0) {
        setScale(element.clientHeight / SCREEN.height);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={cn("flex justify-center", className)}>
      <div className="min-w-0 rounded-[34px] border-[8px] border-neutral-900 bg-neutral-900 shadow-xl">
        <div
          ref={screen}
          className="relative max-w-full overflow-hidden rounded-[26px] bg-white"
          style={{
            width: `calc(${SCREEN_HEIGHT} * ${SCREEN.width} / ${SCREEN.height})`,
            aspectRatio: `${SCREEN.width} / ${SCREEN.height}`,
          }}
        >
          <div
            className="absolute left-0 top-0 origin-top-left"
            style={{
              width: SCREEN.width,
              height: SCREEN.height,
              transform: `scale(${scale})`,
            }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A phone has no scrollbar, and one in the frame would narrow its 390 pt screen. */
function hideScrollbar(event: SyntheticEvent<HTMLIFrameElement>) {
  const root = event.currentTarget.contentDocument?.documentElement;
  if (root) root.style.scrollbarWidth = "none";
}

/** A page of the store or the app in a phone. */
export function PhonePreview({
  className,
  frameRef,
  reloadKey,
  src,
  title,
}: {
  className?: string;
  frameRef?: Ref<HTMLIFrameElement>;
  /** A new value reloads the frame. */
  reloadKey: Key;
  src: string;
  title: string;
}) {
  return (
    <PhoneFrame className={className}>
      <iframe
        ref={frameRef}
        key={reloadKey}
        src={src}
        title={title}
        onLoad={hideScrollbar}
        className="block size-full border-0 bg-white"
      />
    </PhoneFrame>
  );
}
