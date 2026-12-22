"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Section, StatusBadge, netApi } from "@/components/extraaaz/network-ui";
import type { ViewerInfo } from "@/components/extraaaz/network-console";

/** An organisation's own KYC (FR-3, FR-4): submitted by the owner or finance, decided by the parent. */
export function KycPanel({ viewer, onSubmitted }: { viewer: ViewerInfo; onSubmitted: () => void }) {
  const org = viewer.organisation;
  const [form, setForm] = useState({
    legalName: "",
    gstin: "",
    pan: "",
    phone: "",
    bankAccountName: "",
    ifsc: "",
    accountNumber: "",
    agreementUrl: "",
  });
  if (!org) return null;
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async () => {
    const ok = await netApi.post(`/organisations/${org._id}`, {
      action: "submit_kyc",
      ...form,
      gstin: form.gstin || undefined,
      phone: form.phone || undefined,
    });
    if (ok) onSubmitted();
  };

  return (
    <Section title={`KYC for ${org.name}`} actions={<StatusBadge status={org.kycDecision ?? (org.kycSubmittedAt ? "pending" : "not submitted")} />}>
      {org.kycDecision === "approved" ? (
        <p className="text-sm text-muted-foreground">Your KYC is approved. Contact the platform to change bank details.</p>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted-foreground">
            Your parent organisation reviews these details. Withdrawals go only to this bank account.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Legal name">
              <Input value={form.legalName} onChange={set("legalName")} />
            </Field>
            <Field label="PAN">
              <Input value={form.pan} onChange={set("pan")} placeholder="ABCDE1234F" />
            </Field>
            <Field label="GSTIN" hint="Optional if not GST registered">
              <Input value={form.gstin} onChange={set("gstin")} />
            </Field>
            <Field label="Phone">
              <Input value={form.phone} onChange={set("phone")} placeholder="+91" />
            </Field>
            <Field label="Bank account name">
              <Input value={form.bankAccountName} onChange={set("bankAccountName")} />
            </Field>
            <Field label="IFSC">
              <Input value={form.ifsc} onChange={set("ifsc")} placeholder="HDFC0001234" />
            </Field>
            <Field label="Account number">
              <Input value={form.accountNumber} onChange={set("accountNumber")} inputMode="numeric" />
            </Field>
            <Field label="Signed agreement link" hint="Upload the signed PDF to your media library and paste its URL">
              <Input value={form.agreementUrl} onChange={set("agreementUrl")} />
            </Field>
          </div>
          <Button className="mt-3" onClick={submit}>
            Submit for review
          </Button>
        </>
      )}
    </Section>
  );
}
