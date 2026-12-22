/**
 * KYC field checks (FR-4). Format only: whether a GSTIN or PAN is real is a
 * question for the verification provider Leebykart picks, and until then a
 * parent approves by reading the documents.
 */

const GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** 15 characters: state code, PAN, entity number, Z, checksum. */
export function isValidGstin(value: string): boolean {
  const gstin = value.trim().toUpperCase();
  if (!/^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) return false;
  return gstinChecksum(gstin.slice(0, 14)) === gstin[14];
}

/** The GSTN mod-36 check character over the first 14 characters. */
export function gstinChecksum(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const code = GSTIN_CHARSET.indexOf(first14[i]!);
    const product = code * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARSET[(36 - (sum % 36)) % 36]!;
}

export function isValidPan(value: string): boolean {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(value.trim().toUpperCase());
}

export function isValidIfsc(value: string): boolean {
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(value.trim().toUpperCase());
}

/** The PAN inside a GSTIN must be the PAN declared beside it. */
export function gstinMatchesPan(gstin: string, pan: string): boolean {
  return gstin.trim().toUpperCase().slice(2, 12) === pan.trim().toUpperCase();
}

/** Two-digit GST state code of a GSTIN, used to choose CGST+SGST or IGST. */
export function gstinStateCode(gstin: string | null | undefined): string | null {
  const code = gstin?.trim().slice(0, 2);
  return code && /^[0-9]{2}$/.test(code) ? code : null;
}

export interface KycCheck {
  ok: boolean;
  problems: string[];
}

export function checkKyc(input: {
  legalName?: string;
  gstin?: string;
  pan?: string;
  ifsc?: string;
  accountNumber?: string;
  agreementUrl?: string;
}): KycCheck {
  const problems: string[] = [];
  if (!input.legalName?.trim()) problems.push("Legal name is required");
  if (!input.pan || !isValidPan(input.pan)) problems.push("PAN must look like ABCDE1234F");
  if (input.gstin) {
    if (!isValidGstin(input.gstin)) problems.push("GSTIN is not valid");
    else if (input.pan && !gstinMatchesPan(input.gstin, input.pan)) problems.push("GSTIN does not contain this PAN");
  }
  if (!input.ifsc || !isValidIfsc(input.ifsc)) problems.push("IFSC must look like HDFC0001234");
  if (!input.accountNumber || !/^[0-9]{9,18}$/.test(input.accountNumber)) {
    problems.push("Bank account number must be 9 to 18 digits");
  }
  if (!input.agreementUrl?.trim()) problems.push("Signed agreement is required");
  return { ok: problems.length === 0, problems };
}
