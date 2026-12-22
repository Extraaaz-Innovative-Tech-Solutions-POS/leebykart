"use client";

import { Bike } from "lucide-react";
import { useEffect, useState } from "react";
import Link from "@/components/language/link";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import type { ApplicationState } from "@/contracts/mobile/rider/v1/application";
import { apiClient } from "@/lib/api/client";

export interface RiderMenuEntry {
  href: string;
  apply: string;
  mine: string;
}

/**
 * The account menu's rider entry: "Become a rider", and "My rider
 * application" once the signed-in visitor has one. The menu's content mounts
 * when it opens, so the application is asked for then and never on page load;
 * until it answers, the entry reads "Become a rider".
 */
export function RiderMenuItem({ entry, locale }: { entry: RiderMenuEntry; locale: string }) {
  const [hasApplication, setHasApplication] = useState(false);

  useEffect(() => {
    let live = true;
    apiClient.get<ApplicationState>("/api/rider-application", { query: { locale } }).then(
      (state) => {
        if (live) setHasApplication(Boolean(state.application));
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [locale]);

  return (
    <DropdownMenuItem asChild>
      <Link href={entry.href}>
        <Bike className="mr-2 h-4 w-4" />
        {hasApplication ? entry.mine : entry.apply}
      </Link>
    </DropdownMenuItem>
  );
}
