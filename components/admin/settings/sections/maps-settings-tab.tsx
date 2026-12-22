"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { NumberInput } from "@/components/ui/number-input";
import { WarningBanner } from "@/components/ui/warning-banner";
import { SecretInput } from "@/components/admin/settings/fields/secret-input";
import { SettingList, SettingRow, SettingSwitchItem, SettingUnit } from "@/components/admin/settings/fields/setting-row";
import { credentialMeta } from "@/components/admin/settings/fields/use-credential-meta";
import type { Settings } from "@/components/admin/settings/types";
import { DEFAULT_TILE_URL } from "@/lib/maps/defaults";
import { SettingsTabHeader } from "./settings-tab-header";
import { StickySaveFooter } from "./sticky-save-footer";

/**
 * Settings → Maps (lib/maps/config.ts): the one map provider every map in the
 * store uses, OpenStreetMap's own settings, the store's Google keys, whether
 * Google's routes include live traffic, and the delivery pin, live tracking and
 * route history rules.
 *
 * The keys are credentials: they are written here and never shown back (the
 * page only knows whether one is stored). Google is used only when both of its
 * keys are saved; otherwise the apps draw OpenStreetMap, and the header says
 * which of the two is really in use, as the server reads the saved settings.
 */
export function MapsSettingsTab(props: {
  settings: Settings;
  isSaving: boolean;
  isDirty: boolean;
  updateField: (path: string, value: unknown) => void;
  onSave: () => void | Promise<unknown>;
  onDiscard?: () => void;
}) {
  const t = useTranslations("admin.settings.maps");
  const tSettings = useTranslations("admin.settings");
  const { settings, updateField } = props;
  const maps = settings.maps;
  const osm = maps?.osm;
  const google = maps?.google;
  const provider = maps?.provider ?? "osm";
  const styleSource = maps?.style?.source ?? "openfreemap";

  // The server's reading of what is saved; OpenStreetMap until it says otherwise.
  const inUse = settings._meta?.maps?.effectiveProvider ?? "osm";

  // A key is there when it is typed, or stored and not removed (null).
  const serverKeyStored = credentialMeta(settings, "maps.google.serverKey");
  const serverKeyThere =
    (typeof google?.serverKey === "string" && google.serverKey.trim() !== "") ||
    (google?.serverKey !== null && serverKeyStored.set);
  const browserKeyThere = Boolean(google?.browserKey?.trim());
  const routingKeyStored = credentialMeta(settings, "maps.osm.routingKey");
  const keysMissing = provider === "google" && !(serverKeyThere && browserKeyThere);

  const setWhole = (path: string) => (next: number | undefined) => {
    if (next !== undefined) updateField(path, next);
  };

  return (
    <div className="space-y-4">
      <SettingsTabHeader
        title={t("title")}
        description={t("description")}
        meta={
          <Badge variant={inUse === "google" ? "default" : "secondary"}>
            {t("inUse", { provider: inUse === "google" ? t("providers.google") : t("providers.osm") })}
          </Badge>
        }
      >
        <p className="text-muted-foreground text-sm">{t("bothKeysNote")}</p>
      </SettingsTabHeader>

      <Card>
        <CardHeader>
          <CardTitle>{t("provider.title")}</CardTitle>
          <CardDescription>{t("provider.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <SettingList>
            <SettingRow inputId="maps-provider" label={t("provider.label")} hint={t("provider.hint")}>
              <NativeSelect
                id="maps-provider"
                className="w-full"
                value={provider}
                onChange={(event) => updateField("maps.provider", event.target.value)}
              >
                <option value="osm">{t("provider.osm")}</option>
                <option value="google">{t("provider.google")}</option>
              </NativeSelect>
            </SettingRow>
          </SettingList>
          {keysMissing ? <WarningBanner>{t("keysMissing")}</WarningBanner> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("style.title")}</CardTitle>
          <CardDescription>{t("style.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow inputId="maps-style-source" label={t("style.source.label")} hint={t("style.source.hint")}>
              <NativeSelect
                id="maps-style-source"
                className="w-full"
                value={styleSource}
                onChange={(event) => updateField("maps.style.source", event.target.value)}
              >
                <option value="openfreemap">{t("style.source.openfreemap")}</option>
                <option value="raster">{t("style.source.raster")}</option>
                <option value="custom">{t("style.source.custom")}</option>
              </NativeSelect>
            </SettingRow>
            {styleSource === "custom" ? (
              <>
                <SettingRow inputId="maps-style-url" label={t("style.styleUrl.label")} hint={t("style.styleUrl.hint")}>
                  <Input
                    id="maps-style-url"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://tiles.example/styles/light.json"
                    value={maps?.style?.styleUrl ?? ""}
                    onChange={(event) => updateField("maps.style.styleUrl", event.target.value)}
                  />
                </SettingRow>
                <SettingRow inputId="maps-style-url-dark" label={t("style.styleUrlDark.label")} hint={t("style.styleUrlDark.hint")}>
                  <Input
                    id="maps-style-url-dark"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://tiles.example/styles/dark.json"
                    value={maps?.style?.styleUrlDark ?? ""}
                    onChange={(event) => updateField("maps.style.styleUrlDark", event.target.value)}
                  />
                </SettingRow>
              </>
            ) : null}
          </SettingList>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("providers.osm")}</CardTitle>
          <CardDescription>{t("osm.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow
              inputId="maps-tile-url"
              label={t("osm.tileUrl.label")}
              hint={t("osm.tileUrl.hint", { z: "{z}", x: "{x}", y: "{y}" })}
            >
              <Input
                id="maps-tile-url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder={DEFAULT_TILE_URL}
                value={osm?.tileUrl ?? ""}
                onChange={(event) => updateField("maps.osm.tileUrl", event.target.value)}
              />
            </SettingRow>

            <SettingRow inputId="maps-routing-url" label={t("osm.routingUrl.label")} hint={t("osm.routingUrl.hint")}>
              <Input
                id="maps-routing-url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://router.example.com"
                value={osm?.routingUrl ?? ""}
                onChange={(event) => updateField("maps.osm.routingUrl", event.target.value)}
              />
            </SettingRow>

            <SettingRow
              inputId="maps-routing-key"
              label={t("osm.routingKey.label")}
              hint={t("osm.routingKey.hint")}
              align="start"
            >
              <div className="w-full">
                <SecretInput
                  id="maps-routing-key"
                  value={typeof osm?.routingKey === "string" ? osm.routingKey : ""}
                  onChange={(value) => updateField("maps.osm.routingKey", value)}
                  onClear={() => updateField("maps.osm.routingKey", null)}
                  secretSet={osm?.routingKey !== null && routingKeyStored.set}
                  maskedHint={routingKeyStored.hint}
                  placeholderWhenUnset={t("optional")}
                />
              </div>
            </SettingRow>
          </SettingList>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("providers.google")}</CardTitle>
          <CardDescription>{t("google.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow
              inputId="maps-google-server-key"
              label={t("google.serverKey.label")}
              hint={t("google.serverKey.hint")}
              align="start"
            >
              <div className="w-full">
                <SecretInput
                  id="maps-google-server-key"
                  value={typeof google?.serverKey === "string" ? google.serverKey : ""}
                  onChange={(value) => updateField("maps.google.serverKey", value)}
                  onClear={() => updateField("maps.google.serverKey", null)}
                  secretSet={google?.serverKey !== null && serverKeyStored.set}
                  maskedHint={serverKeyStored.hint}
                  placeholderWhenUnset="AIza…"
                />
              </div>
            </SettingRow>

            <SettingRow
              inputId="maps-google-browser-key"
              label={t("google.browserKey.label")}
              hint={t("google.browserKey.hint")}
              align="start"
            >
              <Input
                id="maps-google-browser-key"
                autoComplete="off"
                spellCheck={false}
                placeholder="AIza…"
                value={google?.browserKey ?? ""}
                onChange={(event) => updateField("maps.google.browserKey", event.target.value)}
              />
            </SettingRow>

            <SettingSwitchItem
              title={t("google.traffic.title")}
              description={t("google.traffic.description")}
              checked={google?.trafficAware ?? false}
              onCheckedChange={(value) => updateField("maps.google.trafficAware", value)}
            />
          </SettingList>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("delivery.title")}</CardTitle>
          <CardDescription>{t("delivery.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow inputId="maps-delivery-pin" label={t("delivery.pin.label")} hint={t("delivery.pin.hint")}>
              <NativeSelect
                id="maps-delivery-pin"
                className="w-full"
                value={maps?.deliveryPin ?? "optional"}
                onChange={(event) => updateField("maps.deliveryPin", event.target.value)}
              >
                <option value="off">{t("delivery.pin.off")}</option>
                <option value="optional">{t("delivery.pin.optional")}</option>
                <option value="required">{t("delivery.pin.required")}</option>
              </NativeSelect>
            </SettingRow>

            <SettingRow
              inputId="maps-live-tracking"
              label={t("delivery.tracking.label")}
              hint={t("delivery.tracking.hint")}
            >
              <NativeSelect
                id="maps-live-tracking"
                className="w-full"
                value={maps?.liveTracking ?? "dispatch_and_customers"}
                onChange={(event) => updateField("maps.liveTracking", event.target.value)}
              >
                <option value="dispatch_and_customers">{t("delivery.tracking.dispatchAndCustomers")}</option>
                <option value="dispatch_only">{t("delivery.tracking.dispatchOnly")}</option>
                <option value="off">{t("delivery.tracking.off")}</option>
              </NativeSelect>
            </SettingRow>

            <SettingRow inputId="maps-history-days" label={t("delivery.history.label")} hint={t("delivery.history.hint")}>
              <NumberInput
                id="maps-history-days"
                min={1}
                max={365}
                step={1}
                className="w-24"
                value={maps?.locationHistoryDays ?? 30}
                whenEmpty="keep"
                normalize={Math.trunc}
                onValueChange={setWhole("maps.locationHistoryDays")}
              />
              <SettingUnit>{t("delivery.history.unit")}</SettingUnit>
            </SettingRow>
          </SettingList>
        </CardContent>
      </Card>

      <StickySaveFooter
        label={tSettings("saveChanges")}
        isSaving={props.isSaving}
        isDirty={props.isDirty}
        disabled={props.isSaving || !props.isDirty}
        onSave={props.onSave}
        onDiscard={props.onDiscard}
      />
    </div>
  );
}
