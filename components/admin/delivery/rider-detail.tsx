"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { FileText, History, Loader2, MapPin, Receipt, Truck, User, Wallet } from "lucide-react";
import { useRouter } from "@/hooks/use-locale-navigation";
import { AdminFormStickyHeader } from "@/components/admin/admin-form-sticky-header";
import { DetailFormSkeleton } from "@/components/admin/detail-form-skeleton";
import { Button } from "@/components/ui/button";
import { useConfirmation } from "@/components/ui/confirmation-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/toast-notification";
import { ApiClientError, apiClient, describeApiError } from "@/lib/api/client";
import { formatCurrency } from "@/lib/intl/money";
import { RiderDetailHeader, type RiderHeaderData } from "./rider-detail-header";
import { RiderActivityTab } from "./rider-activity-tab";
import { RiderDocumentsCard } from "./rider-documents-card";
import { RiderJobsTab } from "./rider-jobs-tab";
import { RiderLiveTab } from "./rider-live-tab";
import { RiderProfileTab, type RiderPayoutAccount, type RiderProfileDraft } from "./rider-profile-tab";
import { RiderTransactionsTab } from "./rider-transactions-tab";
import { RiderWalletTab, type RiderHandover, type RiderWallet, type RiderWalletEntry } from "./rider-wallet-tab";

interface RiderProfileView {
  userId: string;
  vehicleType?: string;
  numberPlate?: string;
  locationIds: string[];
  maxActiveJobs?: number | null;
  payPlanId?: string | null;
  cashLimit?: number | null;
  /** The rider's own balance floor; the store's applies when it is absent. */
  minimumBalance?: number | null;
  onDuty: boolean;
  isActive: boolean;
  documentsPausedAt?: string;
  lastDeliveredAt?: string;
  payoutAccount?: RiderPayoutAccount;
  user?: { name?: string; email?: string; image?: string; status?: string };
}

interface Branch {
  _id: string;
  name: string;
}

function draftOf(profile: RiderProfileView): RiderProfileDraft {
  return {
    vehicleType: profile.vehicleType ?? "",
    numberPlate: profile.numberPlate ?? "",
    locationIds: profile.locationIds ?? [],
    maxActiveJobs: profile.maxActiveJobs ?? null,
    payPlanId: profile.payPlanId ?? "",
    cashLimit: profile.cashLimit ?? null,
    isActive: profile.isActive,
  };
}

/** A section the viewer's team role does not reach answers 403; it is left out, not an error. */
const isForbidden = (error: unknown) => error instanceof ApiClientError && error.status === 403;

const TAB_TRIGGER_CLASS =
  "flex-none gap-1.5 rounded-none border-0 border-b-2 border-transparent bg-transparent px-3 py-2.5 font-medium text-muted-foreground shadow-none transition-colors hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none dark:data-[state=active]:bg-transparent dark:data-[state=active]:border-primary";

/**
 * One rider (/admin/riders/[id]), laid out as a customer's page is
 * (customer-detail-shell.tsx): a bar with Save and Back, the rider's card with
 * their figures, and tabs for their profile, jobs, wallet and documents.
 *
 * Each part loads from its own route, so a dispatcher who may not see pay or
 * take cash still gets the profile; a part the team role does not reach is
 * left out. A change of money loads the money again and never the profile, so
 * an edit in progress survives a payout.
 */
export function RiderDetail(props: {
  riderId: string;
  payPlans: Array<{ id: string; name: string; isDefault: boolean }>;
  storeDefaults: { maxActiveJobs: number; cashLimit: number; minimumBalance?: number | null };
  currency: string;
  canPay: boolean;
  /** View or pay riders: the statement on the Transactions tab. */
  canViewPay: boolean;
  canViewDocuments: boolean;
  canReviewDocuments: boolean;
}) {
  const locale = useLocale();
  const router = useRouter();
  const { confirm } = useConfirmation();
  const [profile, setProfile] = useState<RiderProfileView | null>(null);
  const [draft, setDraft] = useState<RiderProfileDraft | null>(null);
  const [savedDraft, setSavedDraft] = useState<RiderProfileDraft | null>(null);
  const [wallet, setWallet] = useState<RiderWallet | null>(null);
  const [entries, setEntries] = useState<RiderWalletEntry[] | null>(null);
  const [handovers, setHandovers] = useState<RiderHandover[] | null>(null);
  const [openJobs, setOpenJobs] = useState<number | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState("profile");

  const base = `/api/admin/riders/${props.riderId}`;
  const money = useCallback(
    (value: number, currency?: string | null) =>
      formatCurrency(value, currency || wallet?.currency || props.currency, locale),
    [locale, props.currency, wallet?.currency],
  );

  const isDirty = useMemo(
    () => draft !== null && savedDraft !== null && JSON.stringify(draft) !== JSON.stringify(savedDraft),
    [draft, savedDraft],
  );
  const isDirtyRef = useRef(isDirty);
  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  // State is set only in the requests' callbacks, so the effect below does not
  // render a second time before the answers are in.
  const loadProfile = useCallback(
    () =>
      apiClient.get<{ rider: RiderProfileView; wallet: RiderWallet }>(base).then(
        (result) => {
          setProfile(result.rider);
          setDraft(draftOf(result.rider));
          setSavedDraft(draftOf(result.rider));
          setWallet(result.wallet);
        },
        (error) => {
          if (error instanceof ApiClientError && error.status === 404) setMissing(true);
          else toast.error(describeApiError(error, "The rider could not be loaded."));
        },
      ),
    [base],
  );

  const loadMoney = useCallback(
    () =>
      Promise.allSettled([
        apiClient.get<{ wallet: RiderWallet; entries: RiderWalletEntry[] }>(`${base}/wallet`),
        apiClient.get<{ items: RiderHandover[] }>(`${base}/handovers`),
      ]).then(([statement, cash]) => {
        if (statement.status === "fulfilled") {
          setWallet(statement.value.wallet);
          setEntries(statement.value.entries ?? []);
        } else {
          if (!isForbidden(statement.reason)) setEntries([]);
          // The rider's own route carries the wallet too, for a team role the statement refuses.
          void apiClient.get<{ wallet: RiderWallet }>(base).then(
            (main) => setWallet(main.wallet),
            () => undefined,
          );
        }
        if (cash.status === "fulfilled") setHandovers(cash.value.items ?? []);
        else if (!isForbidden(cash.reason)) setHandovers([]);
      }),
    [base],
  );

  // The jobs a rider holds now, from the Jobs tab's own counts: one row asked for, the counts beside it.
  const loadOpenJobs = useCallback(
    () =>
      apiClient.get<{ counts?: { open?: number } }>(`${base}/jobs`, { query: { limit: 1 } }).then(
        (result) => setOpenJobs(result.counts?.open ?? 0),
        () => setOpenJobs(null),
      ),
    [base],
  );

  useEffect(() => {
    void loadProfile();
    void loadMoney();
    void loadOpenJobs();
    void apiClient.get<Branch[]>("/api/admin/locations").then(
      (places) => setBranches(Array.isArray(places) ? places : []),
      () => undefined,
    );
  }, [loadProfile, loadMoney, loadOpenJobs]);

  // Warn on hard navigation / tab close while there are unsaved changes.
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!isDirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  const patch = useCallback(
    (change: Partial<RiderProfileDraft>) => setDraft((prev) => (prev ? { ...prev, ...change } : prev)),
    [],
  );

  const navigateBack = useCallback(async () => {
    if (
      isDirtyRef.current &&
      !(await confirm({
        title: "Discard unsaved changes?",
        description: "You have unsaved changes on this rider. Leaving now will lose them.",
        confirmText: "Discard",
        cancelText: "Keep editing",
        variant: "destructive",
      }))
    ) {
      return;
    }
    router.push(`/${locale}/admin/riders`);
  }, [confirm, locale, router]);

  const save = useCallback(async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await apiClient.put(base, {
        vehicleType: draft.vehicleType || null,
        numberPlate: draft.numberPlate,
        locationIds: draft.locationIds,
        maxActiveJobs: draft.maxActiveJobs,
        payPlanId: draft.payPlanId || null,
        cashLimit: draft.cashLimit,
        isActive: draft.isActive,
      });
      toast.success("Rider saved.");
      void loadProfile();
    } catch (error) {
      toast.error(describeApiError(error, "The rider could not be saved."));
    } finally {
      setSaving(false);
    }
  }, [base, draft, loadProfile]);

  if (missing) {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <p className="text-sm text-muted-foreground">This rider does not exist, or is no longer a rider.</p>
        <Button type="button" variant="outline" size="sm" onClick={() => router.push(`/${locale}/admin/riders`)}>
          Back to riders
        </Button>
      </div>
    );
  }

  const loading = !profile || !draft;
  // A balance under its floor is what pauses a rider's offers (the same half-cent tolerance as the server's).
  const balance = wallet ? wallet.earnings - wallet.cashHeld : null;
  const floor = profile?.minimumBalance ?? props.storeDefaults.minimumBalance ?? null;
  const header: RiderHeaderData = {
    name: profile?.user?.name,
    email: profile?.user?.email,
    image: profile?.user?.image,
    isActive: profile?.isActive ?? true,
    onDuty: profile?.onDuty ?? false,
    documentsPaused: Boolean(profile?.documentsPausedAt),
    earned: money(wallet?.earnings ?? 0),
    cashHeld: money(wallet?.cashHeld ?? 0),
    balance: money(balance ?? 0),
    jobsPaused: balance !== null && floor !== null && balance < floor - 0.005,
    openJobs,
    lastDeliveredAt: profile?.lastDeliveredAt,
  };

  const tabs = [
    { value: "profile", label: "Profile", icon: User },
    { value: "live", label: "Live", icon: MapPin },
    { value: "jobs", label: "Jobs", icon: Truck },
    { value: "wallet", label: "Wallet", icon: Wallet },
    ...(props.canViewPay ? [{ value: "transactions", label: "Transactions", icon: Receipt }] : []),
    ...(props.canViewDocuments ? [{ value: "documents", label: "Documents", icon: FileText }] : []),
    { value: "activity", label: "Activity", icon: History },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <AdminFormStickyHeader
        className="!mx-0 -mt-2 border-b-0 px-0 shadow-none md:px-0"
        title="Rider Details"
        description="View and update the rider's delivery profile, jobs, pay and documents"
        status={isDirty ? <span className="text-xs font-medium text-amber-600">Unsaved changes</span> : null}
        actions={
          <>
            <Button size="sm" onClick={() => void save()} disabled={loading || saving || !isDirty}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save changes
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void navigateBack()} disabled={saving}>
              Back to riders
            </Button>
          </>
        }
      />

      <RiderDetailHeader data={header} loading={loading} />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-6">
        <TabsList className="h-auto w-full justify-start gap-1 overflow-x-auto rounded-none border-b bg-transparent p-0">
          {tabs.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value} className={TAB_TRIGGER_CLASS}>
              <tab.icon className="h-4 w-4" />
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="profile">
          {loading ? (
            <DetailFormSkeleton cards={4} />
          ) : (
            <RiderProfileTab
              draft={draft}
              patch={patch}
              branches={branches}
              payPlans={props.payPlans}
              storeDefaults={props.storeDefaults}
              currency={props.currency}
              payoutAccount={profile.payoutAccount}
            />
          )}
        </TabsContent>

        <TabsContent value="live">
          <RiderLiveTab />
        </TabsContent>

        <TabsContent value="jobs">
          <RiderJobsTab riderId={props.riderId} />
        </TabsContent>

        <TabsContent value="wallet">
          <RiderWalletTab
            riderId={props.riderId}
            currency={props.currency}
            wallet={wallet}
            handovers={handovers}
            entries={entries}
            canPay={props.canPay}
            money={money}
            onChanged={() => void loadMoney()}
          />
        </TabsContent>

        {props.canViewPay ? (
          <TabsContent value="transactions">
            <RiderTransactionsTab riderId={props.riderId} />
          </TabsContent>
        ) : null}

        {props.canViewDocuments ? (
          <TabsContent value="documents">
            <RiderDocumentsCard riderId={props.riderId} canReview={props.canReviewDocuments} />
          </TabsContent>
        ) : null}
        <TabsContent value="activity">
          <RiderActivityTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
