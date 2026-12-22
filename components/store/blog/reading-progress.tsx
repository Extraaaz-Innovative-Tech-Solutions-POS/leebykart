"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Where the bar is drawn. A sticky header is the usual case: the bar is
 * hung under the header's own wrapper, so it rides wherever the header goes
 * — through a hide-on-scroll row sliding off, a row folding, the bar
 * shrinking — with no height to measure and no frame of lag. A header that
 * is not sticky scrolls away, so the bar pins to the top of the window
 * instead (the body is the host then).
 */
function findHost(): HTMLElement {
  const header = document.querySelector<HTMLElement>("[data-sticky-header]");
  return header && getComputedStyle(header).position === "sticky"
    ? header
    : document.body;
}

// The header is not part of this tree and the server has no DOM, so the host
// is read from the document on the client only; nothing in it changes while
// the article is open.
const subscribeNever = () => () => {};
const noHostOnServer = () => null;

/**
 * A thin bar under the store header that fills as the article is read, in
 * the theme's primary colour. It spans the children — the masthead, the
 * picture and the body — and is full when the bottom of the last of them
 * reaches the bottom of the window; the related articles and the comments
 * after it are not part of the reading.
 *
 * It is scroll-linked, so the fill is written straight onto the element
 * from a requestAnimationFrame, not through React state: a re-render per
 * scroll frame would be the whole cost of the effect.
 */
export function ReadingProgress({ children }: { children: ReactNode }) {
  const regionRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);
  const host = useSyncExternalStore(subscribeNever, findHost, noHostOnServer);
  const pinned = host === null || host === document.body;

  useEffect(() => {
    const region = regionRef.current;
    const fill = fillRef.current;
    if (!region || !fill || !host) return;

    let frame = 0;
    let lastProgress = -1;
    const update = () => {
      frame = 0;
      const rect = region.getBoundingClientRect();
      // Where the region starts being read: its top reaching the bottom of
      // the header. A pinned bar has no header under it.
      const header = pinned ? 0 : host.offsetHeight;
      const start = window.scrollY + rect.top - header;
      const end = window.scrollY + rect.bottom - window.innerHeight;
      // A region that fits the window has nothing to scroll through.
      const progress =
        end > start
          ? Math.min(1, Math.max(0, (window.scrollY - start) / (end - start)))
          : 0;
      if (progress === lastProgress) return;
      lastProgress = progress;
      fill.style.transform = `scaleX(${progress})`;
      fill.style.opacity = progress > 0 ? "1" : "0";
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // Images and embeds in the body load after the first paint and move the
    // end of the region; no scroll event comes with that.
    const observer = new ResizeObserver(schedule);
    observer.observe(region);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [host, pinned]);

  return (
    <>
      <div ref={regionRef}>{children}</div>
      {host
        ? createPortal(
            <div
              aria-hidden="true"
              className={
                pinned
                  ? "pointer-events-none fixed inset-x-0 top-0 z-50 h-[3px]"
                  : "pointer-events-none absolute inset-x-0 top-full h-[3px]"
              }
            >
              {/* The fill grows from the reading edge: the right in RTL. */}
              <div
                ref={fillRef}
                className="h-full w-full origin-left bg-primary opacity-0 transition-opacity duration-200 motion-reduce:transition-none rtl:origin-right"
                style={{ transform: "scaleX(0)" }}
              />
            </div>,
            host,
          )
        : null}
    </>
  );
}
