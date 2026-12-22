"use client";

import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { CircleCheck, Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Where a settings page's save bar is drawn: a slot at the end of the
 * settings column (`SettingsShell`), sticky to the bottom of the screen. A
 * bar rendered inside a card used to stick only while that card was on
 * screen, so on a long page Save showed up only at its very end. `undefined`
 * outside the settings frame (the bar stays where it is rendered), `null`
 * while the frame's slot is mounting.
 */
export const SaveBarSlotContext = createContext<HTMLElement | null | undefined>(
  undefined,
);

export function StickySaveFooter({
  label,
  isSaving,
  isDirty,
  disabled,
  onSave,
  onDiscard,
  children,
  className,
}: {
  label: string;
  isSaving: boolean;
  isDirty?: boolean;
  disabled?: boolean;
  onSave: () => void | Promise<unknown>;
  /** Shows a Discard button. Pass it only where it undoes every edit the bar counts. */
  onDiscard?: () => void;
  children?: ReactNode;
  className?: string;
}) {
  const t = useTranslations("admin.settings.saveBar");
  const slot = useContext(SaveBarSlotContext);

  const isDisabled = disabled ?? (isSaving || isDirty === false);

  // Always there, so Save is in reach at any moment: switched off, and saying
  // so, while there is nothing to save. Sticky, not fixed: it needs no
  // offsets for a sidebar that collapses, and at the end of the page it
  // settles below the last row instead of covering it. One bar per page: a
  // save reloads every section from the server, so a page that edits two
  // sections saves both through one bar (Multi-Vendor Mode does).
  const bar = (
    <div
      className={cn(
        "pointer-events-none sticky bottom-0 z-40 py-3",
        className,
      )}
    >
      <div className="@container bg-card pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-2.5 shadow-lg">
        {isDirty !== undefined ? (
          <p
            aria-live="polite"
            className={cn(
              "flex basis-full items-center gap-2 text-sm font-medium @lg:flex-1 @lg:basis-auto",
              !isDirty && "text-muted-foreground",
            )}
          >
            {isDirty ? (
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full bg-amber-500"
              />
            ) : (
              <CircleCheck aria-hidden className="size-4 shrink-0" />
            )}
            {isDirty ? t("unsaved") : t("saved")}
          </p>
        ) : (
          <span className="hidden flex-1 @lg:block" />
        )}
        {children}
        {onDiscard && isDirty !== false ? (
          <Button
            variant="outline"
            className="flex-1 @lg:flex-none"
            disabled={isSaving}
            onClick={onDiscard}
          >
            {t("discard")}
          </Button>
        ) : null}
        <Button
          className="flex-1 @lg:flex-none"
          onClick={() => onSave()}
          disabled={isDisabled}
        >
          {isSaving ? (
            <Loader2 className="h-4 w-4 animate-spin me-2" />
          ) : (
            <Save className="h-4 w-4 me-2" />
          )}
          {label}
        </Button>
      </div>
    </div>
  );

  // Inside the settings frame the bar goes to the frame's slot; until the
  // slot has mounted, nowhere, so it never shows at a card's end first.
  if (slot === undefined) return bar;
  return slot ? createPortal(bar, slot) : null;
}
