"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Section, StatusBadge, netApi, useNetworkData } from "@/components/extraaaz/network-ui";

/** A seller's or supplier's network KYC: needed before the first withdrawal. */
export function VendorKycPanel() {
  const { data, reload } = useNetworkData<{ vendors: Array<{ network?: { pan?: string; kycApprovedAt?: string | null } }> }>("/vendors");
  const me = data?.vendors[0]?.network;
  const [form, setForm] = useState({ gstin: "", pan: "", ifsc: "", accountName: "", accountNumber: "", agreementUrl: "" });
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const status = me?.kycApprovedAt ? "approved" : me?.pan ? "pending" : "not submitted";

  return (
    <Section title="KYC and bank account" actions={<StatusBadge status={status} />}>
      {me?.kycApprovedAt ? (
        <p className="text-sm text-muted-foreground">Approved. Withdrawals go to this account.</p>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="PAN"><Input value={form.pan} onChange={set("pan")} /></Field>
            <Field label="GSTIN" hint="Optional if not registered"><Input value={form.gstin} onChange={set("gstin")} /></Field>
            <Field label="Account holder name"><Input value={form.accountName} onChange={set("accountName")} /></Field>
            <Field label="Account number"><Input value={form.accountNumber} onChange={set("accountNumber")} /></Field>
            <Field label="IFSC"><Input value={form.ifsc} onChange={set("ifsc")} /></Field>
            <Field label="Signed agreement link"><Input value={form.agreementUrl} onChange={set("agreementUrl")} /></Field>
          </div>
          <Button
            className="mt-3"
            onClick={async () => {
              if (await netApi.post("/vendors", { action: "submit_kyc", ...form, gstin: form.gstin || undefined })) void reload();
            }}
          >
            Submit for approval
          </Button>
        </>
      )}
    </Section>
  );
}
