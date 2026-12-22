"use client";

import { useTranslations } from "next-intl";
import { useWatch, type UseFormReturn } from "react-hook-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
} from "@/components/ui/form";
import { NumberInput } from "@/components/ui/number-input";
import {
  ORDER_QUANTITY_CAP,
  validateOrderQuantityPolicy,
  type OrderQuantityPolicyField,
  type OrderQuantityPolicyIssue,
} from "@/lib/products/order-quantity-policy";
import type { ProductFormData } from "@/components/admin/product-form/schema";

interface QuantityRulesCardProps {
  form: UseFormReturn<ProductFormData>;
  /**
   * What the shelf holds now, or null when stock is not a limit (digital,
   * untracked, or sold past zero) or the product has variants, which are
   * `limitingVariants` instead. Below the minimum, the card says no one can
   * buy.
   */
  limitingStock: number | null;
  /**
   * The variants' own stock, for a product that has them and whose stock is a
   * limit. The rule judges each variant alone — two never pool their units to
   * reach a minimum — so the card asks each one, not their total.
   */
  limitingVariants?: ReadonlyArray<{ name: string; stock: number }> | null;
}

/** How many short variants the notice names before it trails off. */
const NAMED_VARIANTS = 3;

/**
 * Settings → product: how many units one order line may take — the minimum
 * order quantity, the pack it is sold in and an optional most. The rule is
 * lib/products/order-quantity-policy.ts; the storefront, the cart, the app
 * and checkout all read it from there.
 *
 * A value that breaks the rule is said under its field as the merchant
 * types, and blocks the save; nothing is rounded into a number they did not
 * type. Shared by the admin's and the vendor's product forms.
 */
export function QuantityRulesCard({ form, limitingStock, limitingVariants }: QuantityRulesCardProps) {
  const t = useTranslations("admin.productForm.quantityRules");
  const rules = useWatch({ control: form.control, name: "quantityRules" });
  const issues = validateOrderQuantityPolicy(rules ?? {});
  const issueFor = (field: OrderQuantityPolicyField) =>
    issues.find((issue) => issue.field === field);

  const issueText = (issue: OrderQuantityPolicyIssue) => {
    switch (issue.code) {
      case "whole":
        return t("errors.whole", { cap: issue.cap });
      case "belowMinimum":
        return t("errors.belowMinimum", { min: issue.minimum });
      case "notMultiple": {
        const options = [issue.lower, issue.upper].filter(
          (value): value is number => value !== undefined,
        );
        return options.length
          ? t("errors.notMultiple", {
              increment: issue.increment,
              options: options.join(" / "),
            })
          : t("errors.notMultipleNoOption", { increment: issue.increment });
      }
    }
  };

  const minimum = Number(rules?.minOrderQuantity) || 1;
  const stockBelowMinimum =
    limitingStock !== null && minimum > 1 && limitingStock < minimum;
  // Variants: none that reaches the minimum means no one can buy the product;
  // some short of it means only those cannot be bought.
  const shortVariants =
    limitingVariants && minimum > 1
      ? limitingVariants.filter((variant) => variant.stock < minimum)
      : [];
  const noVariantReachesMinimum =
    shortVariants.length > 0 && shortVariants.length === limitingVariants?.length;
  const shortVariantNames =
    shortVariants
      .slice(0, NAMED_VARIANTS)
      .map((variant) => variant.name)
      .join(", ") + (shortVariants.length > NAMED_VARIANTS ? "…" : "");

  const field = (
    name: OrderQuantityPolicyField,
    label: string,
    options: { optional?: boolean; hint?: string } = {},
  ) => {
    const issue = issueFor(name);
    return (
      <FormField
        control={form.control}
        name={`quantityRules.${name}`}
        render={({ field: input }) => (
          <FormItem>
            <FormLabel>{label}</FormLabel>
            <FormControl>
              <NumberInput
                // No min or max: an out-of-range value is said, not clamped.
                step={1}
                placeholder={options.optional ? t("maximumPlaceholder") : "1"}
                value={input.value}
                whenEmpty={options.optional ? undefined : "keep"}
                onValueChange={(next) =>
                  input.onChange(options.optional ? (next ?? null) : next)
                }
                onBlur={input.onBlur}
                name={input.name}
                ref={input.ref}
                aria-invalid={issue ? true : undefined}
              />
            </FormControl>
            {issue ? (
              <p className="text-sm font-medium text-destructive">{issueText(issue)}</p>
            ) : options.hint ? (
              <p className="text-xs text-muted-foreground">{options.hint}</p>
            ) : null}
          </FormItem>
        )}
      />
    );
  };

  return (
    <Card className="gap-2">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* items-start: a field with a message under it must not stretch
            its neighbours and push their labels down. */}
        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-3">
          {field("minOrderQuantity", t("minimum"))}
          {field("quantityIncrement", t("increment"), { hint: t("incrementHint") })}
          {field("maxOrderQuantity", t("maximum"), { optional: true })}
        </div>
        {stockBelowMinimum ? (
          <p className="rounded-lg border border-status-on-warning/30 bg-status-warning px-3 py-2 text-sm text-status-on-warning">
            {t("stockBelowMinimum", { stock: limitingStock, min: minimum })}
          </p>
        ) : null}
        {noVariantReachesMinimum ? (
          <p className="rounded-lg border border-status-on-warning/30 bg-status-warning px-3 py-2 text-sm text-status-on-warning">
            {t("stockBelowMinimumVariants", {
              stock: Math.max(...(limitingVariants ?? []).map((variant) => variant.stock)),
              min: minimum,
            })}
          </p>
        ) : shortVariants.length > 0 ? (
          <p className="rounded-lg border border-status-on-warning/30 bg-status-warning px-3 py-2 text-sm text-status-on-warning">
            {t("variantsBelowMinimum", { min: minimum, variants: shortVariantNames })}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {t("cap", { cap: ORDER_QUANTITY_CAP })}
        </p>
      </CardContent>
    </Card>
  );
}
