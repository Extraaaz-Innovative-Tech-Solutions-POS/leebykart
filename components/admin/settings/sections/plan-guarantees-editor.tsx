"use client";

import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NumberInput } from "@/components/ui/number-input";
import { cn } from "@/lib/utils";
import type { RiderPayGuaranteeSettings } from "@/components/admin/settings/types";
import { SectionStub } from "./section-stub";

/** The server's own cap (section-registry.ts). */
const MAX_GUARANTEES = 20;
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

function newId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** What is wrong with a plan's guarantees, one entry per guarantee; the tab blocks saving while any is. */
export function guaranteeProblems(guarantees: RiderPayGuaranteeSettings[] = []) {
  return guarantees.map((guarantee) => ({
    noName: !guarantee.name.trim(),
    noDays: guarantee.days.length === 0,
    badTime: !TIME_OF_DAY.test(guarantee.from) || !TIME_OF_DAY.test(guarantee.to),
  }));
}

/**
 * Windows in which the store tops a rider's pay up to an amount (PLAN §6.2 M2b),
 * edited inside one pay plan. The window is in the store's time zone; one whose
 * end is not after its start runs past midnight. A rider is only topped up when
 * they were online in the window and every condition set below holds; a
 * condition left empty is not checked.
 */
export function PlanGuaranteesEditor(props: {
  guarantees?: RiderPayGuaranteeSettings[];
  onChange?: (next: RiderPayGuaranteeSettings[]) => void;
  currency?: string;
  /** Keeps the field ids of two plans apart. */
  idPrefix?: string;
}) {
  const t = useTranslations("admin.settings.riderPay.guarantees");
  const { guarantees, onChange } = props;
  if (!guarantees || !onChange) {
    return <SectionStub title={t("title")} description={t("stubDescription")} />;
  }
  const weekdays = [t("day.sun"), t("day.mon"), t("day.tue"), t("day.wed"), t("day.thu"), t("day.fri"), t("day.sat")];
  const prefix = props.idPrefix ?? "guarantee";
  const problems = guaranteeProblems(guarantees);

  const patch = (index: number, change: Partial<RiderPayGuaranteeSettings>) =>
    onChange(guarantees.map((guarantee, i) => (i === index ? { ...guarantee, ...change } : guarantee)));
  const patchCondition = (index: number, change: Partial<RiderPayGuaranteeSettings["conditions"]>) =>
    patch(index, { conditions: { ...guarantees[index].conditions, ...change } });
  const toggleDay = (index: number, day: number) => {
    const days = guarantees[index].days;
    patch(index, { days: days.includes(day) ? days.filter((value) => value !== day) : [...days, day].sort((a, b) => a - b) });
  };
  const add = () =>
    onChange([
      ...guarantees,
      { id: newId(), name: "", days: [], from: "12:00", to: "15:00", amount: 0, conditions: {} },
    ]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {guarantees.length === 0 ? <p className="text-muted-foreground text-sm">{t("empty")}</p> : null}
        {guarantees.map((guarantee, index) => {
          const id = `${prefix}-${index}`;
          const problem = problems[index];
          return (
            <div key={guarantee.id} className="space-y-4 rounded-md border p-4">
              <div className="flex items-end gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Label htmlFor={`${id}-name`}>{t("name")}</Label>
                  <Input
                    id={`${id}-name`}
                    maxLength={100}
                    placeholder={t("namePlaceholder")}
                    value={guarantee.name}
                    onChange={(event) => patch(index, { name: event.target.value })}
                  />
                  {problem.noName ? <p className="text-destructive text-xs">{t("nameRequired")}</p> : null}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("remove", { name: guarantee.name || t("unnamed") })}
                  onClick={() => onChange(guarantees.filter((_, i) => i !== index))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>

              <div className="space-y-1.5">
                <Label id={`${id}-days`}>{t("days")}</Label>
                <div role="group" aria-labelledby={`${id}-days`} className="flex flex-wrap gap-2">
                  {weekdays.map((label, day) => {
                    const on = guarantee.days.includes(day);
                    return (
                      <button
                        key={label}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleDay(index, day)}
                        className={cn(
                          "h-9 min-w-12 rounded-md border px-3 text-sm",
                          on ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted",
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                {problem.noDays ? <p className="text-destructive text-xs">{t("noDays")}</p> : null}
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-from`}>{t("from")}</Label>
                  <Input id={`${id}-from`} type="time" value={guarantee.from} onChange={(event) => patch(index, { from: event.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-to`}>{t("to")}</Label>
                  <Input id={`${id}-to`} type="time" value={guarantee.to} onChange={(event) => patch(index, { to: event.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-amount`}>{props.currency ? t("guaranteedIn", { currency: props.currency }) : t("guaranteed")}</Label>
                  <NumberInput
                    id={`${id}-amount`}
                    min={0}
                    step={0.01}
                    value={guarantee.amount}
                    whenEmpty={0}
                    onValueChange={(next) => patch(index, { amount: next ?? 0 })}
                  />
                </div>
              </div>
              {problem.badTime ? <p className="text-destructive text-xs">{t("badTime")}</p> : null}
              <p className="text-muted-foreground text-xs">{t("storeTime")}</p>

              <div className="grid gap-4 sm:grid-cols-2">
                <ConditionField
                  id={`${id}-online`}
                  label={t("online")}
                  value={guarantee.conditions.minOnlineMinutes}
                  onChange={(next) => patchCondition(index, { minOnlineMinutes: next })}
                />
                <ConditionField
                  id={`${id}-acceptance`}
                  label={t("acceptance")}
                  max={100}
                  value={guarantee.conditions.minAcceptanceRate}
                  onChange={(next) => patchCondition(index, { minAcceptanceRate: next })}
                />
                <ConditionField
                  id={`${id}-deliveries`}
                  label={t("deliveries")}
                  value={guarantee.conditions.minDeliveries}
                  onChange={(next) => patchCondition(index, { minDeliveries: next })}
                />
                <ConditionField
                  id={`${id}-declines`}
                  label={t("declines")}
                  value={guarantee.conditions.maxDeclines}
                  onChange={(next) => patchCondition(index, { maxDeclines: next })}
                />
              </div>
            </div>
          );
        })}
        <Button type="button" variant="outline" disabled={guarantees.length >= MAX_GUARANTEES} onClick={add}>
          <Plus className="size-4" />
          {t("add")}
        </Button>
      </CardContent>
    </Card>
  );
}

function ConditionField(props: {
  id: string;
  label: string;
  max?: number;
  value: number | null | undefined;
  onChange: (next: number | null) => void;
}) {
  const t = useTranslations("admin.settings.riderPay.guarantees");
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <NumberInput
        id={props.id}
        min={0}
        max={props.max}
        step={1}
        placeholder={t("notChecked")}
        value={props.value ?? null}
        onValueChange={(next) => props.onChange(typeof next === "number" ? next : null)}
      />
    </div>
  );
}
