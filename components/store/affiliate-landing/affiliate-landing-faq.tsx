"use client";

import * as AccordionPrimitive from "@radix-ui/react-accordion";
import { Minus, Plus } from "lucide-react";

export interface AffiliateFaqItem {
  id: string;
  question: string;
  answer: string;
}

/** The FAQ list: one open at a time, the first open on arrival. */
export function AffiliateLandingFaq({ items }: { items: AffiliateFaqItem[] }) {
  return (
    <AccordionPrimitive.Root
      type="single"
      collapsible
      defaultValue={items[0]?.id}
      className="border-t"
    >
      {items.map((item) => (
        <AccordionPrimitive.Item key={item.id} value={item.id} className="border-b">
          <AccordionPrimitive.Header className="m-0">
            <AccordionPrimitive.Trigger className="group flex w-full items-center justify-between gap-6 py-5 text-start text-base font-semibold text-foreground outline-none transition-colors hover:text-primary focus-visible:text-primary sm:text-lg">
              <span>{item.question}</span>
              <span
                aria-hidden
                className="flex size-7 shrink-0 items-center justify-center rounded-full border-[1.5px] border-muted-foreground/60 text-muted-foreground group-data-[state=open]:border-primary group-data-[state=open]:text-primary"
              >
                <Plus className="size-3.5 group-data-[state=open]:hidden" strokeWidth={2.4} />
                <Minus className="hidden size-3.5 group-data-[state=open]:block" strokeWidth={2.4} />
              </span>
            </AccordionPrimitive.Trigger>
          </AccordionPrimitive.Header>
          <AccordionPrimitive.Content className="overflow-hidden data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down">
            <p className="pb-6 pe-0 text-base leading-relaxed text-muted-foreground sm:pe-16">
              {item.answer}
            </p>
          </AccordionPrimitive.Content>
        </AccordionPrimitive.Item>
      ))}
    </AccordionPrimitive.Root>
  );
}
