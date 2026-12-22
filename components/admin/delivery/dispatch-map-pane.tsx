"use client";

import { Card } from "@/components/ui/card";
import { DispatchMap } from "./dispatch/map/dispatch-map";

/**
 * The map across the dispatch page, above the board: jobs, riders, branches
 * and zones, updated every 10 seconds. The map draws its own header (title,
 * legend and filters), which needs what it has loaded, and a button in it
 * shows the same map across the whole screen for monitoring.
 */
export function DispatchMapPane() {
  return (
    <section className="min-w-0" aria-label="Dispatch map">
      <Card className="gap-4 px-6 py-5">
        <DispatchMap />
      </Card>
    </section>
  );
}
