"use client";

import Link from "@/components/language/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { NumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import { VEHICLE_LABEL } from "./riders-list";

/** Profile fields the form edits; blank numbers and plan mean "the store default". */
export interface RiderProfileDraft {
  vehicleType: string;
  numberPlate: string;
  locationIds: string[];
  maxActiveJobs: number | null;
  payPlanId: string;
  cashLimit: number | null;
  isActive: boolean;
}

export interface RiderPayoutAccount {
  method?: string;
  accountName?: string;
  accountNumber?: string;
}

const PAYOUT_METHOD_LABEL: Record<string, string> = {
  bank_transfer: "Bank transfer",
  mobile_wallet: "Mobile wallet",
};

/**
 * A rider's Profile tab (/admin/riders/[id]): the cards of a customer's
 * profile, laid out the same, holding what the store sets for the rider and,
 * read-only, where the rider asked to be paid. The page's header saves it.
 */
export function RiderProfileTab(props: {
  draft: RiderProfileDraft;
  patch: (change: Partial<RiderProfileDraft>) => void;
  branches: Array<{ _id: string; name: string }>;
  payPlans: Array<{ id: string; name: string; isDefault: boolean }>;
  storeDefaults: { maxActiveJobs: number; cashLimit: number };
  currency: string;
  payoutAccount?: RiderPayoutAccount;
}) {
  const { draft, patch } = props;
  const defaultPlan = props.payPlans.find((plan) => plan.isDefault) ?? props.payPlans[0];
  const payout = props.payoutAccount;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Delivery profile</CardTitle>
          <CardDescription>Whether the rider works, and what they ride</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <span>
              <span className="block text-sm font-medium">Can deliver</span>
              <span className="block text-xs text-muted-foreground">
                Off, the rider gets no jobs and cannot use the Rider app.
              </span>
            </span>
            <Switch checked={draft.isActive} onCheckedChange={(value) => patch({ isActive: value })} />
          </label>
          <div className="space-y-2">
            <Label htmlFor="rider-vehicle">Vehicle</Label>
            <NativeSelect
              id="rider-vehicle"
              className="w-full"
              value={draft.vehicleType}
              onChange={(event) => patch({ vehicleType: event.target.value })}
            >
              <option value="">—</option>
              {Object.entries(VEHICLE_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-2">
            <Label htmlFor="rider-plate">Number plate</Label>
            <Input
              id="rider-plate"
              maxLength={32}
              value={draft.numberPlate}
              onChange={(event) => patch({ numberPlate: event.target.value })}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Pay and limits</CardTitle>
          <CardDescription>Leave a number or the plan empty to use the store&apos;s default</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="rider-plan">Pay plan</Label>
            <NativeSelect
              id="rider-plan"
              className="w-full"
              value={draft.payPlanId}
              onChange={(event) => patch({ payPlanId: event.target.value })}
            >
              <option value="">
                {defaultPlan ? `Store default (${defaultPlan.name})` : "Store default (no plan yet)"}
              </option>
              {props.payPlans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name}
                </option>
              ))}
            </NativeSelect>
            {props.payPlans.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No pay plan yet: add one in{" "}
                <Link href="/admin/settings/rider-pay" className="text-primary hover:underline">
                  Settings → Rider pay
                </Link>
                .
              </p>
            ) : null}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="rider-max-jobs">Jobs at once</Label>
              <NumberInput
                id="rider-max-jobs"
                min={1}
                max={50}
                step={1}
                placeholder={`Store default (${props.storeDefaults.maxActiveJobs})`}
                value={draft.maxActiveJobs}
                normalize={Math.trunc}
                onValueChange={(next) => patch({ maxActiveJobs: next ?? null })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="rider-cash-limit">Cash limit ({props.currency})</Label>
              <NumberInput
                id="rider-cash-limit"
                min={0}
                step={1}
                placeholder={
                  props.storeDefaults.cashLimit > 0
                    ? `Store default (${props.storeDefaults.cashLimit})`
                    : "Store default (no limit)"
                }
                value={draft.cashLimit}
                onValueChange={(next) => patch({ cashLimit: next ?? null })}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Branches</CardTitle>
          <CardDescription>The rider gets jobs from these branches only. None means every branch</CardDescription>
        </CardHeader>
        <CardContent>
          {props.branches.length === 0 ? (
            <p className="text-sm text-muted-foreground">No branches.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {props.branches.map((branch) => {
                const checked = draft.locationIds.includes(String(branch._id));
                return (
                  <label key={branch._id} className="flex cursor-pointer items-center gap-2 text-sm">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(value) =>
                        patch({
                          locationIds: value
                            ? [...draft.locationIds, String(branch._id)]
                            : draft.locationIds.filter((id) => id !== String(branch._id)),
                        })
                      }
                    />
                    {branch.name}
                  </label>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Payout account</CardTitle>
          <CardDescription>Where the rider asked to be paid. They change it in the Rider app</CardDescription>
        </CardHeader>
        <CardContent>
          {payout?.method || payout?.accountName || payout?.accountNumber ? (
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <div className="space-y-1">
                <dt className="text-xs font-medium text-muted-foreground">Method</dt>
                <dd>{payout.method ? (PAYOUT_METHOD_LABEL[payout.method] ?? payout.method) : "—"}</dd>
              </div>
              <div className="space-y-1">
                <dt className="text-xs font-medium text-muted-foreground">Account name</dt>
                <dd>{payout.accountName || "—"}</dd>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <dt className="text-xs font-medium text-muted-foreground">Account number</dt>
                <dd className="tabular-nums">{payout.accountNumber || "—"}</dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">The rider has not added one yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
