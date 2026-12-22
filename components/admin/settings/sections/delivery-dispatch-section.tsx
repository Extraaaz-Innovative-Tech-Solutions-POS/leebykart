"use client";

import { useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { NumberInput } from "@/components/ui/number-input";
import type { Settings } from "@/components/admin/settings/types";
import {
  SettingList,
  SettingRow,
  SettingSwitchItem,
  SettingUnit,
} from "@/components/admin/settings/fields/setting-row";

const WEIGHTS = [
  { key: "distance", fallback: 0.5 },
  { key: "load", fallback: 0.2 },
  { key: "fairness", fallback: 0.2 },
  { key: "acceptance", fallback: 0.1 },
] as const;

/**
 * How jobs are handed out: the mode first (offers are reachable only from
 * here), then jobs at once, attempts and the road factor; the matching rules
 * are folded under "Advanced matching".
 */
export function DeliveryDispatchSection(props: {
  delivery: Settings["delivery"];
  updateField: (path: string, value: unknown) => void;
}) {
  const t = useTranslations("admin.settings.delivery");
  const { delivery, updateField } = props;

  const setWhole = (path: string) => (next: number | undefined) => {
    if (next !== undefined) updateField(path, next);
  };
  const weightLabels = {
    distance: t("dispatch.weight.distance"),
    load: t("dispatch.weight.load"),
    fairness: t("dispatch.weight.fairness"),
    acceptance: t("dispatch.weight.acceptance"),
  };
  const dispatch = delivery?.dispatch;
  const stacking = dispatch?.stacking;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("dispatch.title")}</CardTitle>
        <CardDescription>{t("dispatch.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <SettingList>
          <SettingRow
            inputId="delivery-dispatch-mode"
            label={t("dispatch.mode.label")}
            hint={t("dispatch.mode.hint")}
          >
            <NativeSelect
              id="delivery-dispatch-mode"
              className="w-full"
              value={dispatch?.mode ?? "direct"}
              onChange={(event) =>
                updateField("delivery.dispatch.mode", event.target.value)
              }
            >
              <option value="direct">{t("dispatch.mode.direct")}</option>
              <option value="offer">{t("dispatch.mode.offer")}</option>
            </NativeSelect>
          </SettingRow>
          {(dispatch?.mode ?? "direct") === "direct" ? (
            <SettingSwitchItem
              title={t("dispatch.autoAssign.title")}
              description={t("dispatch.autoAssign.description")}
              checked={delivery?.autoAssign ?? false}
              onCheckedChange={(on) => updateField("delivery.autoAssign", on)}
            />
          ) : null}

          <SettingRow
            inputId="delivery-max-jobs"
            label={t("maxJobs.label")}
            hint={t("maxJobs.hint")}
          >
            <NumberInput
              id="delivery-max-jobs"
              min={1}
              max={50}
              step={1}
              className="w-24"
              value={delivery?.maxActiveJobsDefault ?? 5}
              whenEmpty="keep"
              normalize={Math.trunc}
              onValueChange={setWhole("delivery.maxActiveJobsDefault")}
            />
            <SettingUnit>{t("maxJobs.unit")}</SettingUnit>
          </SettingRow>

          <SettingRow
            inputId="delivery-attempts"
            label={t("attempts.label")}
            hint={t("attempts.hint")}
          >
            <NumberInput
              id="delivery-attempts"
              min={1}
              max={10}
              step={1}
              className="w-24"
              value={delivery?.attemptsBeforeReturn ?? 2}
              whenEmpty="keep"
              normalize={Math.trunc}
              onValueChange={setWhole("delivery.attemptsBeforeReturn")}
            />
            <SettingUnit>{t("attempts.unit")}</SettingUnit>
          </SettingRow>

          <SettingRow
            inputId="delivery-road-factor"
            label={t("roadFactor.label")}
            hint={t("roadFactor.hint")}
          >
            <NumberInput
              id="delivery-road-factor"
              min={1}
              max={3}
              step={0.1}
              className="w-24"
              value={delivery?.roadFactor ?? 1.3}
              whenEmpty="keep"
              onValueChange={setWhole("delivery.roadFactor")}
            />
            <SettingUnit>×</SettingUnit>
          </SettingRow>
        </SettingList>

        <details className="mt-4 rounded-lg border">
          <summary className="cursor-pointer p-4 text-sm font-medium">
            {t("dispatch.advanced")}
          </summary>
          <SettingList>
            <SettingRow
              inputId="delivery-offer-timeout"
              label={t("dispatch.offerTimeout.label")}
              hint={t("dispatch.offerTimeout.hint")}
            >
              <NumberInput
                id="delivery-offer-timeout"
                min={15}
                max={180}
                step={5}
                className="w-24"
                value={dispatch?.offerTimeoutSeconds ?? 45}
                whenEmpty="keep"
                normalize={Math.trunc}
                onValueChange={setWhole(
                  "delivery.dispatch.offerTimeoutSeconds",
                )}
              />
              <SettingUnit>{t("dispatch.units.seconds")}</SettingUnit>
            </SettingRow>
            <SettingRow
              inputId="delivery-offer-rounds"
              label={t("dispatch.offerRounds.label")}
              hint={t("dispatch.offerRounds.hint")}
            >
              <NumberInput
                id="delivery-offer-rounds"
                min={1}
                max={20}
                step={1}
                className="w-24"
                value={dispatch?.maxOfferRounds ?? 5}
                whenEmpty="keep"
                normalize={Math.trunc}
                onValueChange={setWhole("delivery.dispatch.maxOfferRounds")}
              />
            </SettingRow>
            <SettingRow
              inputId="delivery-search-radius"
              label={t("dispatch.radius.label")}
              hint={t("dispatch.radius.hint")}
            >
              <NumberInput
                id="delivery-search-radius"
                min={0.5}
                max={200}
                step={0.5}
                className="w-24"
                value={dispatch?.searchRadiusKm ?? 8}
                whenEmpty="keep"
                onValueChange={setWhole("delivery.dispatch.searchRadiusKm")}
              />
              <SettingUnit>{t("dispatch.units.km")}</SettingUnit>
            </SettingRow>
            <SettingRow
              inputId="delivery-escalate-after"
              label={t("dispatch.escalate.label")}
              hint={t("dispatch.escalate.hint")}
            >
              <NumberInput
                id="delivery-escalate-after"
                min={1}
                max={240}
                step={1}
                className="w-24"
                value={dispatch?.escalateAfterMinutes ?? 10}
                whenEmpty="keep"
                normalize={Math.trunc}
                onValueChange={setWhole(
                  "delivery.dispatch.escalateAfterMinutes",
                )}
              />
              <SettingUnit>{t("dispatch.units.minutes")}</SettingUnit>
            </SettingRow>
            {WEIGHTS.map((weight) => (
              <SettingRow
                key={weight.key}
                inputId={`delivery-weight-${weight.key}`}
                label={t("dispatch.weight.label", { name: weightLabels[weight.key] })}
                hint={t("dispatch.weight.hint")}
              >
                <NumberInput
                  id={`delivery-weight-${weight.key}`}
                  min={0}
                  max={1}
                  step={0.1}
                  className="w-24"
                  value={dispatch?.weights?.[weight.key] ?? weight.fallback}
                  whenEmpty="keep"
                  onValueChange={setWhole(
                    `delivery.dispatch.weights.${weight.key}`,
                  )}
                />
              </SettingRow>
            ))}
            <SettingSwitchItem
              title={t("dispatch.stacking.title")}
              description={t("dispatch.stacking.description")}
              checked={stacking?.enabled ?? false}
              onCheckedChange={(on) =>
                updateField("delivery.dispatch.stacking.enabled", on)
              }
            />
            {stacking?.enabled ? (
              <>
                <SettingRow
                  inputId="delivery-stack-max"
                  label={t("dispatch.stacking.maxPerRider")}
                >
                  <NumberInput
                    id="delivery-stack-max"
                    min={1}
                    max={10}
                    step={1}
                    className="w-24"
                    value={stacking.maxPerRider ?? 2}
                    whenEmpty="keep"
                    normalize={Math.trunc}
                    onValueChange={setWhole(
                      "delivery.dispatch.stacking.maxPerRider",
                    )}
                  />
                </SettingRow>
                <SettingRow inputId="delivery-stack-window" label={t("dispatch.stacking.window")}>
                  <NumberInput
                    id="delivery-stack-window"
                    min={1}
                    max={120}
                    step={1}
                    className="w-24"
                    value={stacking.windowMinutes ?? 10}
                    whenEmpty="keep"
                    normalize={Math.trunc}
                    onValueChange={setWhole(
                      "delivery.dispatch.stacking.windowMinutes",
                    )}
                  />
                  <SettingUnit>{t("dispatch.units.minutes")}</SettingUnit>
                </SettingRow>
                <SettingRow
                  inputId="delivery-stack-detour"
                  label={t("dispatch.stacking.detour")}
                >
                  <NumberInput
                    id="delivery-stack-detour"
                    min={0}
                    max={50}
                    step={0.5}
                    className="w-24"
                    value={stacking.maxDetourKm ?? 2}
                    whenEmpty="keep"
                    onValueChange={setWhole(
                      "delivery.dispatch.stacking.maxDetourKm",
                    )}
                  />
                  <SettingUnit>{t("dispatch.units.km")}</SettingUnit>
                </SettingRow>
              </>
            ) : null}
          </SettingList>
        </details>
      </CardContent>
    </Card>
  );
}
