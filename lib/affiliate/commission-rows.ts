import "server-only";
import type { Model } from "mongoose";
import {
  AffiliateCommission,
  type IAffiliateCommission,
  type AffiliateCommissionStatus,
} from "@/models/affiliate-commission.model";

/**
 * P1-2's model has integrated — this re-exports it under P1-4's names
 * (written before P1-2 existed in this branch) so every P1-4 call site keeps
 * working unchanged. Earlier this file registered its own loose fallback
 * schema on the same collection when the real model hadn't loaded yet; that
 * depended on *which file happened to import first* ever registering
 * `mongoose.models.AffiliateCommission` — a real risk for a model this many
 * modules reach, now removed by importing the real model file directly
 * instead of probing the mongoose registry.
 */

export type AffiliateCommissionRowStatus = AffiliateCommissionStatus;
export type AffiliateCommissionRow = IAffiliateCommission;
export const AffiliateCommissionRows: Model<IAffiliateCommission> = AffiliateCommission;
