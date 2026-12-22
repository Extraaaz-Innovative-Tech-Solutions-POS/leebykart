"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Settings } from "@/components/admin/settings/types";
import { EnvSourceHint } from "@/components/admin/settings/fields/env-source-hint";
import { SecretInput } from "@/components/admin/settings/fields/secret-input";
import { SettingSwitchRow } from "@/components/admin/settings/fields/setting-switch-row";
import { credentialMeta } from "@/components/admin/settings/fields/use-credential-meta";
import { SettingsTabHeader } from "./settings-tab-header";
import { StickySaveFooter } from "./sticky-save-footer";

const TOKEN_PATH = "mobileApp.shop.expoAccessToken";

/**
 * Settings → Mobile app: the switch for the shopper app's API, the app's link
 * scheme, each platform's app identity and the versions it must be on, and
 * push. The identity fields are what the store's links need to open in the
 * app (/.well-known/apple-app-site-association and assetlinks.json, built in
 * lib/settings/mobile-app-links.ts): iOS the bundle and team IDs, Android
 * the package name and its signing fingerprints.
 *
 * Then the business app (the store's operators) and the Rider app (its own
 * riders), each with its own switch, scheme and versions (OperatorAppCard).
 */
export function MobileAppSettingsTab(props: {
  settings: Settings;
  isSaving: boolean;
  isDirty: boolean;
  updateNestedField: (path: string, value: unknown) => void;
  onSave: () => void | Promise<unknown>;
}) {
  const t = useTranslations();
  const { settings, isSaving, isDirty, updateNestedField, onSave } = props;
  const shop = settings.mobileApp?.shop ?? {};
  const token = credentialMeta(settings, TOKEN_PATH);

  const platforms = [
    {
      id: "ios",
      title: t("admin.settings.mobileApp.iosTitle"),
      block: shop.ios ?? {},
      storeUrlKey: "appStoreUrl",
      storeUrlLabel: t("admin.settings.mobileApp.appStoreUrl"),
      storeUrlSample: "https://apps.apple.com/app/id0000000000",
    },
    {
      id: "android",
      title: t("admin.settings.mobileApp.androidTitle"),
      block: shop.android ?? {},
      storeUrlKey: "playStoreUrl",
      storeUrlLabel: t("admin.settings.mobileApp.playStoreUrl"),
      storeUrlSample: "https://play.google.com/store/apps/details?id=com.example.store",
    },
  ] as const;

  return (
    <div className="space-y-4 pb-24">
      <SettingsTabHeader
        title={t("admin.settings.mobileApp.title")}
        description={t("admin.settings.mobileApp.description")}
      />

      <Card>
        <CardContent className="space-y-6 pt-6">
          <div className="rounded-lg border p-4">
            <SettingSwitchRow
              id="mobileAppEnabled"
              title={t("admin.settings.mobileApp.apiTitle")}
              description={t("admin.settings.mobileApp.apiDesc")}
              checked={Boolean(shop.enabled)}
              onCheckedChange={(value) =>
                updateNestedField("mobileApp.shop.enabled", value)
              }
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="mobileAppScheme">
              {t("admin.settings.mobileApp.scheme")}
            </Label>
            <Input
              id="mobileAppScheme"
              value={shop.scheme ?? ""}
              placeholder="mystore"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) =>
                updateNestedField("mobileApp.shop.scheme", event.target.value)
              }
            />
            <p className="text-sm text-muted-foreground">
              {t("admin.settings.mobileApp.schemeHelp")}
            </p>
          </div>
        </CardContent>
      </Card>

      {platforms.map((platform) => (
        <Card key={platform.id}>
          <CardContent className="space-y-4 pt-6">
            <h4 className="font-medium">{platform.title}</h4>
            {platform.id === "ios" ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="iosBundleId">
                    {t("admin.settings.mobileApp.bundleId")}
                  </Label>
                  <Input
                    id="iosBundleId"
                    value={shop.ios?.bundleId ?? ""}
                    placeholder="com.example.store"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(event) =>
                      updateNestedField("mobileApp.shop.ios.bundleId", event.target.value)
                    }
                  />
                  <p className="text-sm text-muted-foreground">
                    {t("admin.settings.mobileApp.bundleIdHelp")}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="iosTeamId">
                    {t("admin.settings.mobileApp.teamId")}
                  </Label>
                  <Input
                    id="iosTeamId"
                    value={shop.ios?.teamId ?? ""}
                    placeholder="ABCDE12345"
                    autoCapitalize="characters"
                    spellCheck={false}
                    onChange={(event) =>
                      updateNestedField("mobileApp.shop.ios.teamId", event.target.value)
                    }
                  />
                  <p className="text-sm text-muted-foreground">
                    {t("admin.settings.mobileApp.teamIdHelp")}
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="androidPackageName">
                    {t("admin.settings.mobileApp.packageName")}
                  </Label>
                  <Input
                    id="androidPackageName"
                    value={shop.android?.packageName ?? ""}
                    placeholder="com.example.store"
                    autoCapitalize="none"
                    spellCheck={false}
                    onChange={(event) =>
                      updateNestedField(
                        "mobileApp.shop.android.packageName",
                        event.target.value,
                      )
                    }
                  />
                  <p className="text-sm text-muted-foreground">
                    {t("admin.settings.mobileApp.packageNameHelp")}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="androidFingerprints">
                    {t("admin.settings.mobileApp.fingerprints")}
                  </Label>
                  {/* One per line; the save trims, upper-cases and drops blank lines. */}
                  <Textarea
                    id="androidFingerprints"
                    rows={3}
                    className="font-mono text-xs"
                    value={(shop.android?.sha256CertFingerprints ?? []).join("\n")}
                    placeholder="AB:CD:…:EF"
                    spellCheck={false}
                    onChange={(event) =>
                      updateNestedField(
                        "mobileApp.shop.android.sha256CertFingerprints",
                        event.target.value.split("\n"),
                      )
                    }
                  />
                  <p className="text-sm text-muted-foreground">
                    {t("admin.settings.mobileApp.fingerprintsHelp")}
                  </p>
                </div>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor={`${platform.id}MinVersion`}>
                  {t("admin.settings.mobileApp.minVersion")}
                </Label>
                <Input
                  id={`${platform.id}MinVersion`}
                  value={platform.block.minVersion ?? ""}
                  placeholder="1.0.0"
                  inputMode="decimal"
                  onChange={(event) =>
                    updateNestedField(
                      `mobileApp.shop.${platform.id}.minVersion`,
                      event.target.value,
                    )
                  }
                />
                <p className="text-sm text-muted-foreground">
                  {t("admin.settings.mobileApp.minVersionHelp")}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${platform.id}LatestVersion`}>
                  {t("admin.settings.mobileApp.latestVersion")}
                </Label>
                <Input
                  id={`${platform.id}LatestVersion`}
                  value={platform.block.latestVersion ?? ""}
                  placeholder="1.2.0"
                  inputMode="decimal"
                  onChange={(event) =>
                    updateNestedField(
                      `mobileApp.shop.${platform.id}.latestVersion`,
                      event.target.value,
                    )
                  }
                />
                <p className="text-sm text-muted-foreground">
                  {t("admin.settings.mobileApp.latestVersionHelp")}
                </p>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${platform.id}StoreUrl`}>
                {platform.storeUrlLabel}
              </Label>
              <Input
                id={`${platform.id}StoreUrl`}
                type="url"
                value={
                  (platform.block as Record<string, string | undefined>)[
                    platform.storeUrlKey
                  ] ?? ""
                }
                placeholder={platform.storeUrlSample}
                onChange={(event) =>
                  updateNestedField(
                    `mobileApp.shop.${platform.id}.${platform.storeUrlKey}`,
                    event.target.value,
                  )
                }
              />
            </div>
          </CardContent>
        </Card>
      ))}

      <OperatorAppCard
        app="biz"
        block={settings.mobileApp?.biz ?? {}}
        schemeSample="mystorebiz"
        identitySample="com.example.business"
        updateNestedField={updateNestedField}
        copy={{
          title: t("admin.settings.mobileApp.bizTitle"),
          description: t("admin.settings.mobileApp.bizDescription"),
          apiTitle: t("admin.settings.mobileApp.bizApiTitle"),
          apiDesc: t("admin.settings.mobileApp.bizApiDesc"),
          scheme: t("admin.settings.mobileApp.bizScheme"),
          schemeHelp: t("admin.settings.mobileApp.bizSchemeHelp"),
          bundleIdHelp: t("admin.settings.mobileApp.bizBundleIdHelp"),
          packageNameHelp: t("admin.settings.mobileApp.bizPackageNameHelp"),
          minVersionHelp: t("admin.settings.mobileApp.bizMinVersionHelp"),
        }}
      />

      <OperatorAppCard
        app="rider"
        block={settings.mobileApp?.rider ?? {}}
        schemeSample="mystorerider"
        identitySample="com.example.rider"
        updateNestedField={updateNestedField}
        copy={{
          title: t("admin.settings.mobileApp.riderTitle"),
          description: t("admin.settings.mobileApp.riderDescription"),
          apiTitle: t("admin.settings.mobileApp.riderApiTitle"),
          apiDesc: t("admin.settings.mobileApp.riderApiDesc"),
          scheme: t("admin.settings.mobileApp.riderScheme"),
          schemeHelp: t("admin.settings.mobileApp.riderSchemeHelp"),
          bundleIdHelp: t("admin.settings.mobileApp.riderBundleIdHelp"),
          packageNameHelp: t("admin.settings.mobileApp.riderPackageNameHelp"),
          minVersionHelp: t("admin.settings.mobileApp.riderMinVersionHelp"),
        }}
      />

      <Card>
        <CardContent className="space-y-6 pt-6">
          <div className="rounded-lg border p-4">
            <SettingSwitchRow
              id="mobileAppDigitalPurchases"
              title={t("admin.settings.mobileApp.digitalTitle")}
              description={t("admin.settings.mobileApp.digitalDesc")}
              checked={Boolean(shop.allowDigitalPurchases)}
              onCheckedChange={(value) =>
                updateNestedField("mobileApp.shop.allowDigitalPurchases", value)
              }
            />
          </div>

          <div className="space-y-2">
            <SecretInput
              id="mobileAppExpoAccessToken"
              label={t("admin.settings.mobileApp.expoAccessToken")}
              value={shop.expoAccessToken ?? ""}
              onChange={(value) => updateNestedField(TOKEN_PATH, value)}
              onClear={() => updateNestedField(TOKEN_PATH, null)}
              secretSet={token.set}
              maskedHint={token.hint}
              placeholderWhenUnset={t(
                "admin.settings.mobileApp.expoAccessTokenPlaceholder",
              )}
            />
            <p className="text-sm text-muted-foreground">
              {t("admin.settings.mobileApp.expoAccessTokenHelp")}
            </p>
            <EnvSourceHint
              show={Boolean(settings._meta?.envSources?.mobileApp?.expoAccessToken)}
            />
          </div>

          <StickySaveFooter
            label={t("admin.settings.mobileApp.save")}
            isSaving={isSaving}
            isDirty={isDirty}
            onSave={onSave}
          />
        </CardContent>
      </Card>
    </div>
  );
}

/** One app the people running the store use, by its settings key. */
interface OperatorAppBlock {
  enabled?: boolean;
  scheme?: string;
  ios?: Record<string, string | undefined>;
  android?: Record<string, string | string[] | undefined>;
}

/**
 * An app for the people running or delivering for the store — the business
 * app, the Rider app — each with its own switch, scheme (never another app's,
 * checked on save) and versions. The business app opens no store links; the
 * Rider app opens the store's become-a-rider links (invitations), so it has a
 * team ID and signing fingerprints too. Push goes out with the one Expo token below.
 */
function OperatorAppCard({
  app,
  block,
  copy,
  schemeSample,
  identitySample,
  updateNestedField,
}: {
  app: "biz" | "rider";
  block: OperatorAppBlock;
  copy: {
    title: string;
    description: string;
    apiTitle: string;
    apiDesc: string;
    scheme: string;
    schemeHelp: string;
    bundleIdHelp: string;
    packageNameHelp: string;
    minVersionHelp: string;
  };
  schemeSample: string;
  identitySample: string;
  updateNestedField: (path: string, value: unknown) => void;
}) {
  const t = useTranslations();
  const prefix = app === "biz" ? "Biz" : "Rider";
  return (
    <Card>
      <CardContent className="space-y-6 pt-6">
        <div className="space-y-1">
          <h4 className="font-medium">{copy.title}</h4>
          <p className="text-sm text-muted-foreground">
            {copy.description}
          </p>
        </div>

        <div className="rounded-lg border p-4">
          <SettingSwitchRow
            id={`mobileApp${prefix}Enabled`}
            title={copy.apiTitle}
            description={copy.apiDesc}
            checked={Boolean(block.enabled)}
            onCheckedChange={(value) =>
              updateNestedField(`mobileApp.${app}.enabled`, value)
            }
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor={`mobileApp${prefix}Scheme`}>
            {copy.scheme}
          </Label>
          <Input
            id={`mobileApp${prefix}Scheme`}
            value={block.scheme ?? ""}
            placeholder={schemeSample}
            autoCapitalize="none"
            spellCheck={false}
            onChange={(event) =>
              updateNestedField(`mobileApp.${app}.scheme`, event.target.value)
            }
          />
          <p className="text-sm text-muted-foreground">
            {copy.schemeHelp}
          </p>
        </div>

        {(
          [
            {
              id: "ios",
              title: t("admin.settings.mobileApp.iosTitle"),
              block: block.ios ?? {},
              identityKey: "bundleId",
              identityLabel: t("admin.settings.mobileApp.bundleId"),
              identityHelp: copy.bundleIdHelp,
              identitySample,
              storeUrlKey: "appStoreUrl",
              storeUrlLabel: t("admin.settings.mobileApp.appStoreUrl"),
              storeUrlSample: "https://apps.apple.com/app/id0000000000",
            },
            {
              id: "android",
              title: t("admin.settings.mobileApp.androidTitle"),
              block: block.android ?? {},
              identityKey: "packageName",
              identityLabel: t("admin.settings.mobileApp.packageName"),
              identityHelp: copy.packageNameHelp,
              identitySample,
              storeUrlKey: "playStoreUrl",
              storeUrlLabel: t("admin.settings.mobileApp.playStoreUrl"),
              storeUrlSample: `https://play.google.com/store/apps/details?id=${identitySample}`,
            },
          ] as const
        ).map((platform) => {
          const block = platform.block as Record<string, string | undefined>;
          const fingerprints = (platform.block as { sha256CertFingerprints?: string[] }).sha256CertFingerprints ?? [];
          const path = `mobileApp.${app}.${platform.id}`;
          return (
            <div key={platform.id} className="space-y-4 border-t pt-4">
              <h5 className="text-sm font-medium">{platform.title}</h5>
              <div className="space-y-2">
                <Label htmlFor={`${app}${platform.id}Identity`}>
                  {platform.identityLabel}
                </Label>
                <Input
                  id={`${app}${platform.id}Identity`}
                  value={block[platform.identityKey] ?? ""}
                  placeholder={platform.identitySample}
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(event) =>
                    updateNestedField(
                      `${path}.${platform.identityKey}`,
                      event.target.value,
                    )
                  }
                />
                <p className="text-sm text-muted-foreground">
                  {platform.identityHelp}
                </p>
              </div>
              {app === "rider" && platform.id === "ios" ? (
                <div className="space-y-2">
                  <Label htmlFor="riderIosTeamId">
                    {t("admin.settings.mobileApp.teamId")}
                  </Label>
                  <Input
                    id="riderIosTeamId"
                    value={block.teamId ?? ""}
                    placeholder="ABCDE12345"
                    autoCapitalize="characters"
                    spellCheck={false}
                    onChange={(event) =>
                      updateNestedField(`${path}.teamId`, event.target.value)
                    }
                  />
                  <p className="text-sm text-muted-foreground">
                    {t("admin.settings.mobileApp.teamIdHelp")}
                  </p>
                </div>
              ) : null}
              {app === "rider" && platform.id === "android" ? (
                <div className="space-y-2">
                  <Label htmlFor="riderAndroidFingerprints">
                    {t("admin.settings.mobileApp.fingerprints")}
                  </Label>
                  {/* One per line; the save trims, upper-cases and drops blank lines. */}
                  <Textarea
                    id="riderAndroidFingerprints"
                    rows={3}
                    className="font-mono text-xs"
                    value={fingerprints.join("\n")}
                    placeholder="AB:CD:…:EF"
                    spellCheck={false}
                    onChange={(event) =>
                      updateNestedField(
                        `${path}.sha256CertFingerprints`,
                        event.target.value.split("\n"),
                      )
                    }
                  />
                  <p className="text-sm text-muted-foreground">
                    {t("admin.settings.mobileApp.fingerprintsHelp")}
                  </p>
                </div>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor={`${app}${platform.id}MinVersion`}>
                    {t("admin.settings.mobileApp.minVersion")}
                  </Label>
                  <Input
                    id={`${app}${platform.id}MinVersion`}
                    value={block.minVersion ?? ""}
                    placeholder="1.0.0"
                    inputMode="decimal"
                    onChange={(event) =>
                      updateNestedField(`${path}.minVersion`, event.target.value)
                    }
                  />
                  <p className="text-sm text-muted-foreground">
                    {copy.minVersionHelp}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`${app}${platform.id}LatestVersion`}>
                    {t("admin.settings.mobileApp.latestVersion")}
                  </Label>
                  <Input
                    id={`${app}${platform.id}LatestVersion`}
                    value={block.latestVersion ?? ""}
                    placeholder="1.2.0"
                    inputMode="decimal"
                    onChange={(event) =>
                      updateNestedField(
                        `${path}.latestVersion`,
                        event.target.value,
                      )
                    }
                  />
                  <p className="text-sm text-muted-foreground">
                    {t("admin.settings.mobileApp.latestVersionHelp")}
                  </p>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${app}${platform.id}StoreUrl`}>
                  {platform.storeUrlLabel}
                </Label>
                <Input
                  id={`${app}${platform.id}StoreUrl`}
                  type="url"
                  value={block[platform.storeUrlKey] ?? ""}
                  placeholder={platform.storeUrlSample}
                  onChange={(event) =>
                    updateNestedField(
                      `${path}.${platform.storeUrlKey}`,
                      event.target.value,
                    )
                  }
                />
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
