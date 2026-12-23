"use client";

import type { ReactNode } from "react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useKartTheme } from "@/components/kart/kart-root";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

/**
 * A drawer from the bottom on phones and a side panel on desktop. Carries
 * `.kart` and the theme itself, because the sheet portals out of the seller
 * app's root.
 */
export function BottomSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const isMobile = useIsMobile();
  const { theme } = useKartTheme();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        data-kart-theme={theme}
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "kart gap-0 border-0 bg-kart-paper p-0",
          isMobile ? "max-h-[92dvh] rounded-t-[28px]" : "w-full sm:max-w-md",
          className,
        )}
      >
        {isMobile ? (
          <div aria-hidden className="mx-auto mt-3 h-1.5 w-10 shrink-0 rounded-full bg-kart-ink/15" />
        ) : null}
        <div className="px-5 pb-2 pt-4 sm:pt-6">
          <SheetTitle className="pr-8 text-lg font-semibold tracking-tight text-kart-ink">{title}</SheetTitle>
          {description ? (
            <SheetDescription className="mt-0.5 text-sm text-kart-ink-soft">{description}</SheetDescription>
          ) : (
            <SheetDescription className="sr-only">{title}</SheetDescription>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
        {footer ? (
          <div className="border-t border-kart-line bg-kart-surface/90 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
            {footer}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
