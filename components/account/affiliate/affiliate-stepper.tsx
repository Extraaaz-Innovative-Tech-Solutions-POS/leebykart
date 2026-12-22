import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface AffiliateStepperItem {
  key: string;
  label: string;
  description?: string;
  /** `plain`: a numbered step with nothing to track — a how-it-works list, not progress. */
  state: "done" | "active" | "todo" | "plain";
  marker?: React.ReactNode;
}

/** A vertical connected stepper — the affiliate apply rail's "what happens next" and the pending status hero's progress both read from this. */
export function AffiliateStepper({ items }: { items: AffiliateStepperItem[] }) {
  return (
    <ol>
      {items.map((item, index) => (
        <li key={item.key} className="relative flex gap-3 pb-5 last:pb-0">
          {index < items.length - 1 ? (
            <span
              className="absolute top-[26px] bottom-0 left-[13px] w-px bg-border"
              aria-hidden
            />
          ) : null}
          <span
            className={cn(
              "z-10 flex size-[26px] shrink-0 items-center justify-center rounded-full border-2 border-card text-xs font-semibold",
              item.state === "done" && "bg-emerald-600 text-white",
              item.state === "active" &&
                "bg-primary text-primary-foreground ring-4 ring-primary/15",
              item.state === "todo" && "bg-muted text-muted-foreground",
              item.state === "plain" && "bg-muted text-foreground",
            )}
          >
            {item.state === "done" ? <Check className="size-3.5" aria-hidden /> : item.marker}
          </span>
          <div className="min-w-0 pt-0.5">
            <p
              className={cn(
                "text-sm font-medium",
                item.state === "todo" && "text-muted-foreground",
              )}
            >
              {item.label}
            </p>
            {item.description ? (
              <p className="text-xs text-muted-foreground">{item.description}</p>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}
