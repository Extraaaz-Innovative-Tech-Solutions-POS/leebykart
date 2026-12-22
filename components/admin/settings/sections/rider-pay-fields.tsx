"use client";

import { Label } from "@/components/ui/label";
import { NumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import type { Settings } from "@/components/admin/settings/types";

/** What each Rider pay section is given: the settings being edited and how to change one. */
export interface RiderPaySectionProps {
  settings: Settings;
  updateField: (path: string, value: unknown) => void;
}

export function NumberField(props: {
  id: string;
  label: string;
  hint: string;
  unit: string;
  value: number | null;
  max?: number;
  /** Empty means "none" (stored as null) instead of 0. */
  optional?: boolean;
  onChange: (next: number | undefined) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <div className="flex items-center gap-2">
        <NumberInput
          id={props.id}
          min={0}
          max={props.max}
          step={0.01}
          className="w-32"
          value={props.value}
          whenEmpty={props.optional ? undefined : 0}
          onValueChange={props.onChange}
        />
        <span className="text-muted-foreground text-sm">{props.unit}</span>
      </div>
      <p className="text-muted-foreground text-xs">{props.hint}</p>
    </div>
  );
}

/** A switch with its label and a line saying what it does. */
export function SwitchField(props: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <Switch id={props.id} checked={props.checked} onCheckedChange={props.onChange} className="mt-0.5" />
      <div className="space-y-0.5">
        <Label htmlFor={props.id}>{props.label}</Label>
        <p className="text-muted-foreground text-xs">{props.hint}</p>
      </div>
    </div>
  );
}
