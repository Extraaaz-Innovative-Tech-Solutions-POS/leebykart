"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormControl, FormField, FormItem, FormLabel } from "@/components/ui/form";
import { Switch } from "@/components/ui/switch";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import type { ProductFormData } from "@/components/admin/product-form/schema";

/**
 * Cash on delivery only with part paid online now: a cart holding this
 * product pays the advance the store's settings ask for, even where the store
 * leaves it optional. Nothing changes where the store takes no advance.
 */
export function CodAdvanceCard({ form }: { form: UseFormReturn<ProductFormData> }) {
  const t = useTranslations();
  const tr = useFallbackTranslator(t);

  return (
    <Card className="gap-2">
      <CardHeader>
        <CardTitle>{tr("admin.productForm.sections.codAdvance", "Cash on delivery")}</CardTitle>
      </CardHeader>
      <CardContent>
        <FormField
          control={form.control}
          name="codAdvanceRequired"
          render={({ field }) => (
            <FormItem className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <div className="space-y-0.5">
                <FormLabel>
                  {tr("admin.productForm.fields.codAdvanceRequired", "Advance required")}
                </FormLabel>
                <p className="text-xs text-muted-foreground">
                  {tr(
                    "admin.productForm.codAdvanceRequiredHelp",
                    "Cash on delivery for this product needs part paid online at checkout, where the store takes an advance.",
                  )}
                </p>
              </div>
              <FormControl>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              </FormControl>
            </FormItem>
          )}
        />
      </CardContent>
    </Card>
  );
}
