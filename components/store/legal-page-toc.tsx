"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface LegalTocItem {
  /** The section's element id. */
  id: string;
  title: string;
}

/**
 * How far down the window a section's top must come to count as the one
 * being read: a little below the sticky header, where a jump to the section
 * lands its heading.
 */
function readingLine(): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue(
    "--storefront-header-height",
  );
  return (Number.parseFloat(value) || 64) + 100;
}

/** How long a clicked link keeps the mark while the page scrolls to it. */
const CLICK_HOLD_MS = 1000;

/**
 * "On this page" beside a legal page's sections (lg and up): a rail with the
 * section being read marked on it. The mark follows the scroll — the last
 * section whose top has passed under the header — and jumps straight to a
 * section when its link is clicked.
 */
export function LegalPageToc({
  items,
  label,
}: {
  items: LegalTocItem[];
  label: string;
}) {
  const [active, setActive] = useState(items[0]?.id ?? "");
  // A clicked section keeps the mark until its jump has settled, even when
  // the page cannot scroll it all the way up.
  const heldUntil = useRef(0);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      if (Date.now() < heldUntil.current) return;
      const offset = readingLine();
      let current = items[0]?.id ?? "";
      for (const item of items) {
        const element = document.getElementById(item.id);
        if (element && element.getBoundingClientRect().top <= offset) {
          current = item.id;
        }
      }
      // At the very bottom the last sections can never reach the top.
      if (
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 2
      ) {
        current = items.at(-1)?.id ?? current;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [items]);

  return (
    <nav aria-label={label}>
      <p className="mb-3.5 text-[13px] font-semibold text-foreground">
        {label}
      </p>
      <ul className="flex flex-col border-s-2 border-border">
        {items.map((item) => {
          const isActive = item.id === active;
          return (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                aria-current={isActive ? "location" : undefined}
                onClick={() => {
                  heldUntil.current = Date.now() + CLICK_HOLD_MS;
                  setActive(item.id);
                }}
                className={cn(
                  "-ms-0.5 block border-s-2 py-1.5 ps-4 text-sm leading-snug transition-colors",
                  isActive
                    ? "border-primary font-semibold text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {item.title}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * The same contents on smaller screens: one row that opens the list, and
 * closes again once a section is picked.
 */
export function LegalPageTocMobile({
  items,
  label,
  className,
}: {
  items: LegalTocItem[];
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();

  return (
    <nav
      aria-label={label}
      className={cn("rounded-2xl border border-border", className)}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-13 w-full items-center justify-between gap-3 px-4 text-start text-[15px] font-semibold text-foreground"
      >
        {label}
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4.5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open ? (
        <ul
          id={listId}
          className="mx-4 mb-3.5 flex flex-col border-s-2 border-border"
        >
          {items.map((item) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                onClick={() => setOpen(false)}
                className="-ms-0.5 block border-s-2 border-transparent py-2.5 ps-3.5 text-[15px] leading-snug text-foreground/80 hover:border-primary hover:text-foreground"
              >
                {item.title}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </nav>
  );
}
