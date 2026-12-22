import type { VendorFormValues } from "./vendor-detail-types";
const displayFields = new Set<keyof VendorFormValues>([
    "expandedPack", "packLayers", "entitlementNote", "entitlementWarning", "accessMode",
]);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function vendorFormIsDirty(form: VendorFormValues, saved: VendorFormValues) {
    return (Object.keys(form) as Array<keyof VendorFormValues>).some((key) => !displayFields.has(key) && !same(form[key], saved[key]));
}
/** Preserve only actual edits; untouched fields follow new billing/server state. */
export function mergeVendorForm(form: VendorFormValues, saved: VendorFormValues, loaded: VendorFormValues): VendorFormValues {
    const merged = { ...loaded, expandedPack: form.expandedPack };
    for (const key of Object.keys(form) as Array<keyof VendorFormValues>) {
        if (!displayFields.has(key) && !same(form[key], saved[key])) {
            Object.assign(merged, { [key]: form[key] });
        }
    }
    return merged;
}
/** Send edits only, including explicit empty strings for fields being removed. */
export function vendorFormPatch(payload: Record<string, unknown>, form: VendorFormValues, saved: VendorFormValues, replaceCountry = false) {
    const groups: Record<string, Array<keyof VendorFormValues>> = {
        address: ["addressStreet", "addressCity", "addressState", "addressPostalCode", "addressCountry", "addressPhone"],
        bankDetails: ["bankAccountName", "bankAccountNumber", "bankName", "bankRoutingNumber", "bankSwiftCode"],
        documents: ["docBusinessLicense", "docTaxId", "docTaxCertificate", "docGovernmentId"],
    };
    return Object.fromEntries(Object.entries(payload).filter(([key]) => {
        if (key === "address" && replaceCountry)
            return true;
        if (key === "userStatus" && form.status !== saved.status)
            return true;
        const fields = groups[key] ?? [key as keyof VendorFormValues];
        return fields.some((field) => !same(form[field], saved[field]));
    }));
}
