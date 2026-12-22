import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { ApplicationState } from "@/contracts/mobile/rider/v1/application";
import type { RiderWebWords } from "@/lib/delivery/web-words";

type Status = NonNullable<ApplicationState["application"]>["status"];

/** The path an application takes. "Changes requested" is a detour: it is only taken when a reviewer asks. */
const STEPS = ["submitted", "in_review", "changes_needed", "approved"] as const;
type Step = (typeof STEPS)[number];

/** Where the status sits on the path: a draft is before it, an ended application (rejected, withdrawn) is off it. */
function positionOf(status: Status): number {
  if (status === "draft") return -1;
  const index = STEPS.indexOf(status as Step);
  return index;
}

const DOT = "relative flex size-6 shrink-0 items-center justify-center rounded-full";

/**
 * The application's progress (Submitted → In review → Changes requested →
 * Approved) with what to do next at the current step. The step is also said
 * in words, never by colour alone.
 */
export function RiderStatusTimeline({ status, words }: { status: Status; words: RiderWebWords }) {
  const position = positionOf(status);
  const next = status === "draft" ? undefined : words[`status.next.${status}` as const];

  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold tracking-tight">{words["status.timelineTitle"]}</h2>
      {position >= 0 ? (
        <ol>
          {STEPS.map((step, index) => {
            const current = index === position;
            // Changes are asked for on the way to approval: past it, the detour is skipped, not "done".
            const done = index < position && !(step === "changes_needed");
            return (
              <li key={step} className="relative flex gap-3 pb-5 last:pb-0" aria-current={current ? "step" : undefined}>
                {index < STEPS.length - 1 ? (
                  // The line to the next step, in the store's colour once the application is past this one.
                  <span
                    aria-hidden="true"
                    className={index < position ? "absolute start-3 top-7 bottom-1 w-px bg-primary" : "absolute start-3 top-7 bottom-1 w-px bg-border"}
                  />
                ) : null}
                <span
                  aria-hidden="true"
                  className={
                    current
                      ? `${DOT} bg-primary ring-4 ring-primary/15`
                      : done
                        ? `${DOT} bg-primary text-primary-foreground`
                        : `${DOT} border-2 border-border bg-background`
                  }
                >
                  {current ? <span className="size-2 rounded-full bg-primary-foreground" /> : null}
                  {done ? <Check className="size-3.5" strokeWidth={3} /> : null}
                </span>
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-sm">
                  <span className={current ? "font-medium" : "text-muted-foreground"}>{words[`status.${step}` as const]}</span>
                  {current ? <Badge>{words["status.current"]}</Badge> : null}
                  {done ? <span className="text-xs text-muted-foreground">{words["status.done"]}</span> : null}
                  {step === "changes_needed" && !current ? (
                    <span className="text-xs text-muted-foreground">{words["status.ifNeeded"]}</span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <Badge variant="secondary">{words[`status.${status}` as const]}</Badge>
      )}
      {next ? <p className="rounded-xl bg-muted/60 p-4 text-sm text-muted-foreground">{next}</p> : null}
    </div>
  );
}
