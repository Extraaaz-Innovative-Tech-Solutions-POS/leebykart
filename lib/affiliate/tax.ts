import "server-only";
import * as z from "zod";
import { Types } from "mongoose";
import {
  Affiliate,
  AFFILIATE_TAX_STATUS,
  AFFILIATE_TAX_FORM_TYPE,
} from "@/models";
import { NotFoundError, ValidationError } from "@/lib/api/errors";
import { isAffiliateTaxDocumentOwnedBy } from "@/lib/affiliate/tax-documents";
import { getStorageService } from "@/lib/storage";

/**
 * Tax/KYC info and verification (P4-2 — D1/D2 of the P4-2 spec). Gated by
 * `settings.affiliate.requireTaxInfo`: when it is off this is simply unused,
 * never shown, never required.
 */

export const AffiliateTaxInfoSchema = z.object({
  country: z.string().trim().length(2).transform((value) => value.toUpperCase()),
  legalName: z.string().trim().min(1).max(200),
  formType: z.enum([
    AFFILIATE_TAX_FORM_TYPE.BD_TIN,
    AFFILIATE_TAX_FORM_TYPE.BD_NID,
    AFFILIATE_TAX_FORM_TYPE.US_W9,
    AFFILIATE_TAX_FORM_TYPE.INTL_W8BEN,
  ]),
  taxId: z.string().trim().min(1).max(64),
  documentKey: z.string().trim().min(1).max(512),
});
export type AffiliateTaxInfoInput = z.infer<typeof AffiliateTaxInfoSchema>;

/**
 * The applicant's own submission: always starts (or restarts, after a
 * rejection) at `submitted` — an admin, not this call, decides `verified`.
 * A later resubmission simply overwrites the previous one; there is nothing
 * to reconcile, since only the latest submission is ever reviewed.
 */
export async function submitAffiliateTaxInfo(params: {
  affiliateId: string;
  input: AffiliateTaxInfoInput;
}): Promise<void> {
  const affiliate = await Affiliate.findById(params.affiliateId);
  if (!affiliate) throw new NotFoundError("Affiliate");
  if (!isAffiliateTaxDocumentOwnedBy(params.input.documentKey, String(affiliate.userId))) {
    throw new ValidationError({ documentKey: ["Upload your own valid document first"] });
  }
  if (!(await (await getStorageService()).privateFileExists(params.input.documentKey))) {
    throw new ValidationError({ documentKey: ["The uploaded document could not be found. Upload it again"] });
  }

  affiliate.tax = {
    ...affiliate.tax,
    status: AFFILIATE_TAX_STATUS.SUBMITTED,
    formType: params.input.formType,
    country: params.input.country,
    legalName: params.input.legalName,
    taxId: params.input.taxId,
    documentKey: params.input.documentKey,
    submittedAt: new Date(),
    // A resubmission is a fresh review; the previous decision no longer applies.
    reviewedBy: undefined,
    reviewedAt: undefined,
    note: undefined,
  };
  await affiliate.save();
}

/** Admin verification — `tax.status = verified`, `kycVerifiedAt` stamped (spec). */
export async function verifyAffiliateTax(params: {
  affiliateId: string;
  reviewerId: string;
}): Promise<void> {
  const affiliate = await Affiliate.findById(params.affiliateId);
  if (!affiliate) throw new NotFoundError("Affiliate");
  if (affiliate.tax?.status !== AFFILIATE_TAX_STATUS.SUBMITTED) {
    throw new ValidationError("Only a submitted tax form can be verified");
  }

  const now = new Date();
  affiliate.tax.status = AFFILIATE_TAX_STATUS.VERIFIED;
  affiliate.tax.reviewedBy = new Types.ObjectId(params.reviewerId);
  affiliate.tax.reviewedAt = now;
  affiliate.tax.note = undefined;
  affiliate.kycVerifiedAt = now;
  await affiliate.save();
}

/** Admin rejection — a note is required, same rule as rejecting an application. */
export async function rejectAffiliateTax(params: {
  affiliateId: string;
  reviewerId: string;
  note: string;
}): Promise<void> {
  const note = params.note.trim();
  if (!note) throw new ValidationError({ note: ["A reason is required to reject a tax submission."] });

  const affiliate = await Affiliate.findById(params.affiliateId);
  if (!affiliate) throw new NotFoundError("Affiliate");
  if (affiliate.tax?.status !== AFFILIATE_TAX_STATUS.SUBMITTED) {
    throw new ValidationError("Only a submitted tax form can be rejected");
  }

  affiliate.tax.status = AFFILIATE_TAX_STATUS.REJECTED;
  affiliate.tax.reviewedBy = new Types.ObjectId(params.reviewerId);
  affiliate.tax.reviewedAt = new Date();
  affiliate.tax.note = note;
  affiliate.kycVerifiedAt = undefined;
  await affiliate.save();
}
