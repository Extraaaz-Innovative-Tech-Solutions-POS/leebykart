import { describe, expect, it } from "vitest";
import {
  checkKyc,
  gstinChecksum,
  gstinMatchesPan,
  gstinStateCode,
  isValidGstin,
  isValidIfsc,
  isValidPan,
} from "@/lib/extraaaz/kyc";

const PAN = "AAPFU0939F";
const GSTIN_BODY = `27${PAN}1Z`;
const GSTIN = `${GSTIN_BODY}${gstinChecksum(GSTIN_BODY)}`;

describe("KYC checks", () => {
  it("validates PAN and IFSC formats", () => {
    expect(isValidPan(PAN)).toBe(true);
    expect(isValidPan("AAPFU0939")).toBe(false);
    expect(isValidIfsc("HDFC0001234")).toBe(true);
    expect(isValidIfsc("HDFC1001234")).toBe(false);
  });

  it("validates the GSTIN checksum and PAN inside it", () => {
    expect(isValidGstin(GSTIN)).toBe(true);
    const wrong = GSTIN.slice(0, 14) + (GSTIN[14] === "A" ? "B" : "A");
    expect(isValidGstin(wrong)).toBe(false);
    expect(gstinMatchesPan(GSTIN, PAN)).toBe(true);
    expect(gstinMatchesPan(GSTIN, "ABCDE1234F")).toBe(false);
    expect(gstinStateCode(GSTIN)).toBe("27");
  });

  it("collects every problem in one pass", () => {
    const result = checkKyc({ legalName: "", pan: "bad", ifsc: "bad", accountNumber: "12", agreementUrl: "" });
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(5);
    expect(
      checkKyc({
        legalName: "Acme Traders",
        pan: PAN,
        gstin: GSTIN,
        ifsc: "HDFC0001234",
        accountNumber: "123456789012",
        agreementUrl: "https://example.com/a.pdf",
      }).ok,
    ).toBe(true);
  });
});
