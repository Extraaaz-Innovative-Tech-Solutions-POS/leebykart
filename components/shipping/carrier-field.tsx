"use client";

import { useState } from "react";
import { List } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";

const OTHER = "__other__";

/** The words around the picker, in whichever language the screen speaks. */
export interface CarrierFieldLabels {
  placeholder: string;
  search: string;
  empty: string;
  other: string;
  /** The box "Other" opens. */
  otherName: string;
  /** The button that closes the box and shows the list again. */
  backToList: string;
}

/** The admin screens' words, which are written in English. */
export const ENGLISH_CARRIER_FIELD_LABELS: CarrierFieldLabels = {
  placeholder: "Choose a carrier",
  search: "Search carriers...",
  empty: "No carrier found",
  other: "Other",
  otherName: "Carrier name",
  backToList: "Choose from the list",
};

/**
 * A carrier picked from the store's list, or typed in under "Other".
 *
 * The list is `storeCourierChoices` (lib/shipping/courier-choices.ts): names
 * `trackingPageUrl` can link. A name saved before the list existed, or one the
 * list does not hold, opens on "Other" with the name in its box. With no list
 * at all it is the plain box it always was.
 *
 * "Other" swaps the picker for the box rather than adding one under it, so
 * the field stays one row tall beside the tracking number.
 */
export function CarrierField({
  id,
  value,
  onChange,
  choices,
  labels,
  modal,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  choices: string[];
  labels: CarrierFieldLabels;
  /** Set inside a Dialog — see SearchableSelect. */
  modal?: boolean;
}) {
  const matched = choices.find(
    (choice) => choice.toLowerCase() === value.trim().toLowerCase(),
  );
  // Kept once picked, even while its box is still empty.
  const [other, setOther] = useState(() => Boolean(value.trim()) && !matched);

  if (choices.length === 0 || other) {
    return (
      <div className="flex min-w-0 gap-1">
        <Input
          id={id}
          value={value}
          maxLength={100}
          placeholder={choices.length > 0 ? labels.otherName : undefined}
          autoFocus={choices.length > 0}
          className="min-w-0 flex-1"
          onChange={(event) => onChange(event.target.value)}
        />
        {choices.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0"
            aria-label={labels.backToList}
            title={labels.backToList}
            onClick={() => {
              setOther(false);
              onChange("");
            }}
          >
            <List className="h-4 w-4" />
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <SearchableSelect
      id={id}
      modal={modal}
      value={matched ?? ""}
      options={[
        ...choices.map((choice) => ({ value: choice, label: choice })),
        { value: OTHER, label: labels.other },
      ]}
      placeholder={labels.placeholder}
      searchPlaceholder={labels.search}
      emptyText={labels.empty}
      onValueChange={(next) => {
        if (next === OTHER) {
          setOther(true);
          onChange("");
          return;
        }
        onChange(next);
      }}
    />
  );
}
