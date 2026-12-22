"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

type NativeSelectProps = Omit<
  React.SelectHTMLAttributes<HTMLSelectElement>,
  "size"
> & {
  size?: "sm" | "default";
};

/** Radix refuses an item whose value is "", which native selects use for "none" or "the default". */
const EMPTY = "__native_select_empty__";
const toItem = (value: string) => (value === "" ? EMPTY : value);
const fromItem = (value: string) => (value === EMPTY ? "" : value);

type Option = { value: string; label: React.ReactNode; disabled?: boolean };

/** The text of an option's children: what a native select takes as the value of an option without one. */
function textOf(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

/** The `<option>` children, through fragments and arrays, in order. */
function optionsOf(children: React.ReactNode): Option[] {
  const options: Option[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      options.push(...optionsOf((child.props as { children?: React.ReactNode }).children));
      return;
    }
    if (child.type !== "option") return;
    const props = child.props as React.OptionHTMLAttributes<HTMLOptionElement>;
    options.push({
      value: props.value !== undefined ? String(props.value) : textOf(props.children),
      label: props.children ?? props.label ?? "",
      disabled: props.disabled,
    });
  });
  return options;
}

/** What `onChange` gets: the parts of a change event the callers read (`target.value`, `target.name`). */
function changeEventOf(value: string, name?: string, id?: string): React.ChangeEvent<HTMLSelectElement> {
  const target = { value, name: name ?? "", id: id ?? "" } as unknown as EventTarget & HTMLSelectElement;
  return {
    target,
    currentTarget: target,
    type: "change",
    bubbles: true,
    defaultPrevented: false,
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
    isDefaultPrevented: () => false,
    isPropagationStopped: () => false,
    persist: () => undefined,
  } as unknown as React.ChangeEvent<HTMLSelectElement>;
}

/**
 * A select with the API of `<select>` (`value`, `onChange(event)`, `<option>`
 * children) drawn as the admin's styled dropdown: a field-like trigger, and a
 * popover list with the chosen item ticked, instead of the browser's own list.
 * Every screen that used the native element gets the new look unchanged.
 *
 * Like a native select, it shows its first option when the value matches none.
 * `name` still posts with a form (Radix keeps a hidden native select for it).
 */
function NativeSelect({
  className,
  size = "default",
  children,
  value,
  defaultValue,
  onChange,
  disabled,
  required,
  name,
  id,
  title,
  style,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: NativeSelectProps) {
  const options = optionsOf(children);
  const controlled = value !== undefined;
  const [inner, setInner] = React.useState(() =>
    defaultValue !== undefined ? String(defaultValue) : (options[0]?.value ?? ""),
  );
  const current = controlled ? String(value ?? "") : inner;
  const shown = options.some((option) => option.value === current) ? current : (options[0]?.value ?? "");

  return (
    <Select
      value={toItem(shown)}
      onValueChange={(next) => {
        const chosen = fromItem(next);
        if (!controlled) setInner(chosen);
        onChange?.(changeEventOf(chosen, name, id));
      }}
      disabled={disabled}
      required={required}
      name={name}
    >
      <SelectTrigger
        id={id}
        size={size}
        title={title}
        style={style}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        className={cn("min-w-0 justify-between text-left", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" className="max-h-80">
        {options.map((option) => (
          <SelectItem key={option.value} value={toItem(option.value)} disabled={option.disabled}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export { NativeSelect };
