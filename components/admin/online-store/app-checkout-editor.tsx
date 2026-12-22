"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Save } from "lucide-react";
import { createTSafe } from "@/components/admin/online-store/t-safe";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/toast-notification";
import { apiClient, ApiClientError } from "@/lib/api/client";
import {
  APP_CHECKOUT_CONTACT_MODES,
  APP_CHECKOUT_VISIBILITIES,
  normalizeAppCheckout,
  type AppCheckoutOverrides,
} from "@/lib/app-storefront/checkout";
import {
  CONFIGURABLE_ADDRESS_FIELDS,
  type CheckoutContactMode,
  type CheckoutFieldVisibility,
  type ConfigurableAddressField,
} from "@/lib/checkout/checkout-config";

/** The website's checkout as the app inherits it, for the "same as website" lines. */
export interface WebCheckoutSummary {
  guestCheckout: boolean;
  contactMode: CheckoutContactMode;
  orderNote: CheckoutFieldVisibility;
  marketingOptIn: boolean;
  smsOptIn: boolean;
  fields: Record<ConfigurableAddressField, CheckoutFieldVisibility>;
}

const INHERIT = "inherit";

const CONTACT_LABELS: Record<CheckoutContactMode, string> = {
  email: "Email",
  phone: "Phone number",
  email_or_phone: "Email or phone number",
  email_and_phone: "Email and phone number",
};

const VISIBILITY_LABELS: Record<CheckoutFieldVisibility, string> = {
  required: "Required",
  optional: "Optional",
  hidden: "Hidden",
};

const FIELD_LABELS: Record<ConfigurableAddressField, string> = {
  firstName: "First name",
  lastName: "Last name",
  apartment: "Apartment, suite",
  postalCode: "Postal code",
  state: "State / province",
  phone: "Delivery phone",
};

/**
 * Online Store → Mobile App → Checkout. The app's checkout is the website's:
 * whatever the store sets under the website's Checkout reaches the app too.
 * This screen only holds what the store wants different in the app, each
 * setting either "same as website" or its own value, so nothing is copied that
 * could go out of step.
 */
export function AppCheckoutEditor({
  initial,
  web,
  demoMode,
}: {
  initial: AppCheckoutOverrides;
  web: WebCheckoutSummary;
  demoMode: { enabled: boolean; message: string };
}) {
  const tSafe = createTSafe(useTranslations());
  const [overrides, setOverrides] = useState<AppCheckoutOverrides>(initial);
  const [saved, setSaved] = useState<AppCheckoutOverrides>(initial);
  const [saving, setSaving] = useState(false);

  const dirty = JSON.stringify(normalizeAppCheckout(overrides)) !== JSON.stringify(saved);

  const patch = (next: Partial<AppCheckoutOverrides>) =>
    setOverrides((current) => normalizeAppCheckout({ ...current, ...next }));

  const setField = (field: ConfigurableAddressField, value: string) =>
    setOverrides((current) => {
      const fields = { ...current.fields };
      if (value === INHERIT) delete fields[field];
      else fields[field] = value as CheckoutFieldVisibility;
      return normalizeAppCheckout({ ...current, fields });
    });

  const save = async () => {
    if (demoMode.enabled) {
      toast.info(demoMode.message);
      return;
    }
    setSaving(true);
    try {
      const result = await apiClient.put<{ checkout: AppCheckoutOverrides }>(
        "/api/admin/app-storefront/checkout",
        { checkout: overrides },
      );
      const stored = normalizeAppCheckout(result.checkout);
      setSaved(stored);
      setOverrides(stored);
      toast.success(tSafe("admin.appCheckout.saved", "The app's checkout is saved."));
    } catch (error) {
      toast.error(
        error instanceof ApiClientError
          ? error.message
          : tSafe("admin.appCheckout.saveFailed", "Saving the checkout failed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const same = (current: string) =>
    tSafe("admin.appCheckout.sameAsWebsite", "Same as website ({current})", { current });
  const visibility = (value: CheckoutFieldVisibility) =>
    tSafe(`admin.appCheckout.visibility.${value}`, VISIBILITY_LABELS[value]);
  const contact = (value: CheckoutContactMode) =>
    tSafe(`admin.appCheckout.contact.${value}`, CONTACT_LABELS[value]);
  const offered = (value: boolean) =>
    value
      ? tSafe("admin.appCheckout.offered", "Offered")
      : tSafe("admin.appCheckout.notOffered", "Not offered");
  const guest = (value: boolean) =>
    value
      ? tSafe("admin.appCheckout.guestAllowed", "Guests can order")
      : tSafe("admin.appCheckout.guestRefused", "Sign-in required");

  const row = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    options: { value: string; label: string }[],
    hint?: string,
  ) => (
    <div className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="w-full sm:w-72" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  const visibilityOptions = (current: CheckoutFieldVisibility) => [
    { value: INHERIT, label: same(visibility(current)) },
    ...APP_CHECKOUT_VISIBILITIES.map((entry) => ({ value: entry, label: visibility(entry) })),
  ];

  return (
    <div className="space-y-6">
      <section className="divide-y divide-border rounded-lg border border-border bg-card px-4">
        <div className="py-3">
          <h2 className="text-sm font-semibold">
            {tSafe("admin.appCheckout.accountTitle", "Who can order")}
          </h2>
        </div>
        {row(
          tSafe("admin.appCheckout.guest", "Guest checkout"),
          overrides.guestCheckout === undefined ? INHERIT : overrides.guestCheckout ? "on" : "off",
          (value) =>
            patch({ guestCheckout: value === INHERIT ? undefined : value === "on" }),
          [
            { value: INHERIT, label: same(guest(web.guestCheckout)) },
            { value: "on", label: guest(true) },
            { value: "off", label: guest(false) },
          ],
        )}
        {row(
          tSafe("admin.appCheckout.contactMethod", "How the shopper is contacted"),
          overrides.contactMode ?? INHERIT,
          (value) =>
            patch({ contactMode: value === INHERIT ? undefined : (value as CheckoutContactMode) }),
          [
            { value: INHERIT, label: same(contact(web.contactMode)) },
            ...APP_CHECKOUT_CONTACT_MODES.map((mode) => ({ value: mode, label: contact(mode) })),
          ],
        )}
      </section>

      <section className="divide-y divide-border rounded-lg border border-border bg-card px-4">
        <div className="py-3">
          <h2 className="text-sm font-semibold">
            {tSafe("admin.appCheckout.formTitle", "Form")}
          </h2>
        </div>
        {CONFIGURABLE_ADDRESS_FIELDS.map((field) =>
          row(
            tSafe(`admin.appCheckout.fields.${field}`, FIELD_LABELS[field]),
            overrides.fields?.[field] ?? INHERIT,
            (value) => setField(field, value),
            visibilityOptions(web.fields[field]),
          ),
        )}
        {row(
          tSafe("admin.appCheckout.orderNote", "Order note"),
          overrides.orderNote ?? INHERIT,
          (value) =>
            patch({ orderNote: value === INHERIT ? undefined : (value as CheckoutFieldVisibility) }),
          visibilityOptions(web.orderNote),
        )}
      </section>

      <section className="divide-y divide-border rounded-lg border border-border bg-card px-4">
        <div className="py-3">
          <h2 className="text-sm font-semibold">
            {tSafe("admin.appCheckout.marketingTitle", "News and offers")}
          </h2>
        </div>
        {row(
          tSafe("admin.appCheckout.marketingEmail", "Email checkbox"),
          overrides.marketingOptIn === undefined ? INHERIT : overrides.marketingOptIn ? "on" : "off",
          (value) =>
            patch({ marketingOptIn: value === INHERIT ? undefined : value === "on" }),
          [
            { value: INHERIT, label: same(offered(web.marketingOptIn)) },
            { value: "on", label: offered(true) },
            { value: "off", label: offered(false) },
          ],
        )}
        {row(
          tSafe("admin.appCheckout.marketingSms", "Text message checkbox"),
          overrides.smsOptIn === undefined ? INHERIT : overrides.smsOptIn ? "on" : "off",
          (value) => patch({ smsOptIn: value === INHERIT ? undefined : value === "on" }),
          [
            { value: INHERIT, label: same(offered(web.smsOptIn)) },
            { value: "on", label: offered(true) },
            { value: "off", label: offered(false) },
          ],
        )}
      </section>

      <p className="text-xs text-muted-foreground">
        {tSafe(
          "admin.appCheckout.note",
          "Payments, shipping and everything else about checkout follow the website's Checkout settings.",
        )}
      </p>

      <div className="sticky bottom-0 -mx-1 flex items-center justify-end gap-2 border-t border-border bg-background px-1 py-3">
        <Button
          type="button"
          variant="outline"
          disabled={!dirty || saving}
          onClick={() => setOverrides(saved)}
        >
          {tSafe("admin.appCheckout.discard", "Discard changes")}
        </Button>
        <Button
          type="button"
          className="gap-1.5"
          disabled={(!dirty && !demoMode.enabled) || saving}
          onClick={save}
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {tSafe("admin.appCheckout.save", "Save checkout")}
        </Button>
      </div>
    </div>
  );
}
