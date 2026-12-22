"use client";

import { useRef, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Minimize2, PanelRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { UpdatedAgo } from "./map-panel";

/** From this width the side panel stands beside the map; under it, below the map. */
const WIDE_SCREEN = "(min-width: 768px)";

/**
 * The map across the whole screen, above the admin's sidebar and header: a bar
 * with the filters, the map with its legend over a corner, and a side panel
 * that can be folded away (it starts folded on a narrow screen, where it would
 * take the map's room). It is a modal dialog, so it takes the focus and holds
 * it, locks the page behind it, and on Escape or the exit button gives the
 * focus back to the button that opened it. Mounted only while open.
 */
export function MapFullScreen({
  filters,
  legend,
  updatedAt,
  map,
  panel,
}: {
  filters: ReactNode;
  legend: ReactNode;
  updatedAt: number | null;
  /** Where the map goes: an element that fills its parent. */
  map: ReactNode;
  panel: ReactNode;
}) {
  const exit = useRef<HTMLButtonElement>(null);
  const [panelOpen, setPanelOpen] = useState(() => window.matchMedia?.(WIDE_SCREEN).matches ?? true);
  return (
    <DialogPrimitive.Portal>
      {/* The overlay is what locks the page's scroll; the content covers it. */}
      <DialogPrimitive.Overlay className="bg-background fixed inset-0 z-50" />
      <DialogPrimitive.Content
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          exit.current?.focus();
        }}
        className="fixed inset-0 z-50 flex flex-col outline-none"
      >
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2">
          <div className="me-auto flex min-w-0 items-baseline gap-3">
            <DialogPrimitive.Title className="font-semibold">Dispatch map</DialogPrimitive.Title>
            <UpdatedAgo at={updatedAt} />
          </div>
          {filters}
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" aria-expanded={panelOpen} onClick={() => setPanelOpen((open) => !open)}>
              <PanelRight /> Panel
            </Button>
            <DialogPrimitive.Close asChild>
              <Button ref={exit} type="button" variant="outline" size="icon-sm" aria-label="Exit full screen" title="Exit full screen">
                <Minimize2 />
              </Button>
            </DialogPrimitive.Close>
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div className="relative min-h-0 min-w-0 flex-1">
            {map}
            <div className="bg-background/90 absolute start-3 bottom-3 z-10 max-w-[calc(100%-4.5rem)] rounded-md border px-3 py-2 shadow-sm backdrop-blur">
              {legend}
            </div>
          </div>
          {panelOpen ? (
            <aside
              aria-label="Dispatch overview"
              className="bg-background max-h-[45%] shrink-0 overflow-y-auto overscroll-contain border-t px-3 pb-3 md:max-h-none md:w-96 md:border-s md:border-t-0"
            >
              {panel}
            </aside>
          ) : null}
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
