"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { NumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast-notification";
import { apiClient, describeApiError } from "@/lib/api/client";
import type { IRiderPayoutOverride } from "@/models/rider-profile.model";

type Frequency = NonNullable<IRiderPayoutOverride["frequency"]>;

const FREQUENCY_LABEL: Record<Frequency, string> = {
  off: "No scheduled payouts",
  weekly: "Weekly",
  biweekly: "Every two weeks",
  monthly: "Monthly",
};

interface Draft {
  hold: boolean;
  /** Empty: the store's minimum applies. */
  minimum: number | undefined;
  /** Empty: the store's frequency applies. */
  frequency: Frequency | "";
}

const draftOf = (override?: IRiderPayoutOverride | null): Draft => ({
  hold: Boolean(override?.hold),
  minimum: override?.minimum,
  frequency: override?.frequency ?? "",
});

/**
 * One rider's payout schedule (rider page → Wallet tab, PLAN §6.1): hold their
 * scheduled payouts, or give them a minimum or a frequency of their own. Left
 * empty, the store's schedule from Settings → Rider pay applies. The rider is
 * the page's own unless a parent names one.
 */
export function RiderPayoutScheduleCard(props: { riderId?: string }) {
  const params = useParams<{ id?: string }>();
  const riderId = props.riderId ?? params?.id;
  const [saved, setSaved] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    if (!riderId) return Promise.resolve();
    return apiClient.get<{ rider: { payoutOverride?: IRiderPayoutOverride | null } }>(`/api/admin/riders/${riderId}`).then(
      (result) => {
        const next = draftOf(result.rider.payoutOverride);
        setSaved(next);
        setDraft(next);
        setFailed(false);
      },
      (error) => {
        setFailed(true);
        toast.error(describeApiError(error, "The payout schedule could not be loaded."));
      },
    );
  }, [riderId]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (payoutOverride: IRiderPayoutOverride | null, done: string) => {
    setSaving(true);
    try {
      await apiClient.put(`/api/admin/riders/${riderId}`, { payoutOverride });
      toast.success(done);
      await load();
    } catch (error) {
      toast.error(describeApiError(error, "The payout schedule could not be saved."));
    } finally {
      setSaving(false);
    }
  };

  if (!riderId || failed) return null;
  if (!draft || !saved) {
    return (
      <Card>
        <CardContent className="flex justify-center py-8">
          <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Loading" />
        </CardContent>
      </Card>
    );
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const customised = saved.hold || saved.minimum !== undefined || saved.frequency !== "";
  const save = () =>
    send(
      {
        hold: draft.hold,
        ...(draft.minimum !== undefined ? { minimum: draft.minimum } : {}),
        ...(draft.frequency ? { frequency: draft.frequency } : {}),
      },
      "Payout schedule saved.",
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Payout schedule</CardTitle>
        <CardDescription>
          Hold this rider&apos;s payouts, or give them their own minimum or frequency. Left empty, the store&apos;s schedule applies.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex items-center justify-between gap-4 rounded-lg border p-3">
          <span>
            <span className="block text-sm font-medium">Hold payouts</span>
            <span className="block text-xs text-muted-foreground">
              On, no payout is drafted for this rider. Their earnings stay in the wallet.
            </span>
          </span>
          <Switch checked={draft.hold} onCheckedChange={(hold) => setDraft({ ...draft, hold })} />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="payout-minimum">Minimum payout</Label>
            <NumberInput
              id="payout-minimum"
              min={0}
              step={0.01}
              placeholder="Store's minimum"
              value={draft.minimum ?? null}
              onValueChange={(minimum) => setDraft({ ...draft, minimum })}
            />
            <p className="text-xs text-muted-foreground">Balances below it roll over to the next payout.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="payout-frequency">Frequency</Label>
            <NativeSelect
              id="payout-frequency"
              className="w-full"
              value={draft.frequency}
              onChange={(event) => setDraft({ ...draft, frequency: event.target.value as Frequency | "" })}
            >
              <option value="">Store&apos;s frequency</option>
              {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((value) => (
                <option key={value} value={value}>
                  {FREQUENCY_LABEL[value]}
                </option>
              ))}
            </NativeSelect>
            <p className="text-xs text-muted-foreground">The weekday, day and cut-off stay the store&apos;s.</p>
          </div>
        </div>
      </CardContent>
      <CardFooter className="justify-end gap-2">
        {customised ? (
          <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => send(null, "Back to the store's schedule.")}>
            Use the store&apos;s schedule
          </Button>
        ) : null}
        <Button type="button" size="sm" disabled={saving || !dirty} onClick={save}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : null}
          Save
        </Button>
      </CardFooter>
    </Card>
  );
}
