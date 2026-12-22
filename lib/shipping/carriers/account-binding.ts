import "server-only";
import { createHash } from "node:crypto";
import { encryptSecret, decryptSecret, type EncryptedSecret } from "@/lib/auth/secret-box";
import { CarrierAccount } from "@/models/carrier-account.model";
import type { CarrierContext } from "./types";
import { CarrierError, CARRIER_ERROR_CODES } from "./errors";
import { resolveCarrierContext } from "./credentials";

export async function rememberCarrierAccount(context: CarrierContext, vendorId?: unknown): Promise<string> {
  const plain = JSON.stringify(context); // Functions (token-cache callbacks) never leave the process.
  const id = createHash("sha256").update(`${context.accountOwner === "vendor" ? vendorId : "platform"}:${plain}`).digest("hex");
  await CarrierAccount.updateOne({ _id: id }, { $setOnInsert: { secret: encryptSecret(plain, "CARRIER_ENCRYPTION_KEY") } }, { upsert: true });
  return id;
}

export async function bookedCarrierContext(params: Parameters<typeof resolveCarrierContext>[0] & {
  accountId?: string;
  billedTo?: "platform" | "vendor";
}): Promise<CarrierContext> {
  if (params.accountId) {
    const saved = await CarrierAccount.findById(params.accountId).select("+secret").lean<{ secret: EncryptedSecret } | null>();
    if (!saved) throw new CarrierError({ provider: params.provider, code: CARRIER_ERROR_CODES.PROVIDER_ERROR, message: "The carrier account used for this booking is unavailable.", permanent: true });
    const context = JSON.parse(decryptSecret(saved.secret, "CARRIER_ENCRYPTION_KEY")) as CarrierContext;
    if (context.shiprocket) {
      if (context.shiprocket.cachedTokenExpiresAt) context.shiprocket.cachedTokenExpiresAt = new Date(context.shiprocket.cachedTokenExpiresAt);
      context.shiprocket.onToken = async (token, expiresAt) => {
        context.shiprocket!.cachedToken = token;
        context.shiprocket!.cachedTokenExpiresAt = expiresAt;
        await CarrierAccount.updateOne({ _id: params.accountId }, { $set: { secret: encryptSecret(JSON.stringify(context), "CARRIER_ENCRYPTION_KEY") } });
      };
    }
    return context;
  }
  // Legacy labels can at least be pinned to the recorded owner. Never send a
  // vendor's old label to the platform merely because their account was removed.
  const owner = params.billedTo ?? "platform";
  const context = await resolveCarrierContext({ ...params, ignoreEnabled: true, vendor: owner === "platform" ? null : params.vendor });
  if (context.accountOwner !== owner) {
    throw new CarrierError({ provider: params.provider, code: CARRIER_ERROR_CODES.PROVIDER_ERROR, message: "Reconnect the original carrier account to manage this older booking.", permanent: true });
  }
  return context;
}
