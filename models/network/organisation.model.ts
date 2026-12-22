import { mongoose } from "@/lib/db";
import type { InferSchemaType, Model } from "mongoose";
import { ORGANISATION_KINDS } from "@/lib/extraaaz/policy";

const { Schema, models, model } = mongoose;

export const ORGANISATION_STATUSES = ["pending_kyc", "active", "suspended", "rejected"] as const;
export type OrganisationStatus = (typeof ORGANISATION_STATUSES)[number];

export const MEMBER_ROLES = ["owner", "finance", "support", "staff"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

const EncryptedSecretSchema = new Schema(
  {
    version: { type: Number, required: true },
    algorithm: { type: String, required: true },
    iv: { type: String, required: true },
    ciphertext: { type: String, required: true },
    authTag: { type: String, required: true },
  },
  { _id: false },
);

const MemberSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    role: { type: String, enum: MEMBER_ROLES, default: "staff" },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const InviteSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: MEMBER_ROLES, default: "owner" },
    /** sha256 of the token; the plaintext only ever travels in the link. */
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    acceptedAt: { type: Date },
    acceptedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { _id: true },
);

/**
 * KYC as the parent sees it. The bank account number is sealed; only the last
 * four digits are readable, which is what the withdrawal check compares.
 */
const KycSchema = new Schema(
  {
    legalName: { type: String, trim: true, maxlength: 200 },
    gstin: { type: String, trim: true, uppercase: true, maxlength: 15 },
    pan: { type: String, trim: true, uppercase: true, maxlength: 10 },
    email: { type: String, trim: true, lowercase: true },
    phone: { type: String, trim: true, maxlength: 20 },
    emailVerifiedAt: { type: Date },
    phoneVerifiedAt: { type: Date },
    bank: {
      accountName: { type: String, trim: true, maxlength: 200 },
      ifsc: { type: String, trim: true, uppercase: true, maxlength: 11 },
      accountLast4: { type: String, trim: true, maxlength: 4 },
      accountSealed: { type: EncryptedSecretSchema, default: undefined },
    },
    agreementUrl: { type: String, trim: true },
    documents: { type: [{ label: String, url: String }], default: [] },
    submittedAt: { type: Date },
    decision: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
    decidedAt: { type: Date },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User" },
    decisionNote: { type: String, trim: true, maxlength: 1000 },
  },
  { _id: false },
);

/** White-label fields (WL-1..WL-8). Saved here, read live by the portal shell. */
const BrandSchema = new Schema(
  {
    displayName: { type: String, trim: true, maxlength: 120 },
    logoUrl: { type: String, trim: true },
    primaryColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/ },
    accentColor: { type: String, trim: true, match: /^#[0-9a-fA-F]{6}$/ },
    subdomain: { type: String, trim: true, lowercase: true, match: /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/ },
    customDomain: { type: String, trim: true, lowercase: true },
    domainVerificationToken: { type: String },
    domainVerifiedAt: { type: Date },
    certificateStatus: { type: String, enum: ["none", "pending", "issued", "expired", "failed"], default: "none" },
    certificateExpiresAt: { type: Date },
    supportEmail: { type: String, trim: true, lowercase: true },
    supportPhone: { type: String, trim: true },
    helpPage: { type: String, maxlength: 20000 },
    poweredByVisible: { type: Boolean, default: false },
    senderName: { type: String, trim: true, maxlength: 120 },
    senderEmail: { type: String, trim: true, lowercase: true },
    smsSenderId: { type: String, trim: true, maxlength: 11 },
    whatsappNumber: { type: String, trim: true },
    publishedAt: { type: Date },
  },
  { _id: false },
);

const TierBrandPolicySchema = new Schema(
  {
    logo: { type: Boolean, default: true },
    colors: { type: Boolean, default: true },
    domain: { type: Boolean, default: true },
    sender: { type: Boolean, default: true },
  },
  { _id: false },
);

/** What each tier may brand (WL-8). Only the platform node's copy is read. */
const BrandPolicySchema = new Schema(
  {
    franchise: { type: TierBrandPolicySchema, default: () => ({}) },
    distributor: {
      type: TierBrandPolicySchema,
      default: () => ({ logo: true, colors: true, domain: false, sender: false }),
    },
  },
  { _id: false },
);

const OrganisationSchema = new Schema(
  {
    kind: { type: String, enum: ORGANISATION_KINDS, required: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    parentId: { type: Schema.Types.ObjectId, ref: "NetworkOrganisation", default: null },
    /** Every ancestor, root first. Subtree reads are one indexed `$in`. */
    path: { type: [Schema.Types.ObjectId], default: [] },
    status: { type: String, enum: ORGANISATION_STATUSES, default: "pending_kyc" },
    territory: {
      states: { type: [String], default: [] },
      pincodePrefixes: { type: [String], default: [] },
    },
    commissionPlanId: { type: Schema.Types.ObjectId, ref: "NetworkCommissionPlan", default: null },
    /** This organisation's own share, in basis points, when it sets one inside the parent's band. */
    rateBp: { type: Number, min: 0, max: 10000, default: null },
    /** Categories this branch may list from (FR-8); empty is every category its parent allows. */
    catalogueCategoryIds: { type: [String], default: [] },
    /** This organisation's AI calls this month, against AI_MONTHLY_CALL_CAP (phase 8). */
    aiUsage: {
      month: { type: String },
      calls: { type: Number, default: 0 },
      cap: { type: Number, default: null },
    },
    members: { type: [MemberSchema], default: [] },
    invites: { type: [InviteSchema], default: [] },
    kyc: { type: KycSchema, default: () => ({}) },
    brand: { type: BrandSchema, default: () => ({}) },
    brandPolicy: { type: BrandPolicySchema, default: undefined },
    suspendedAt: { type: Date },
    suspendedReason: { type: String, trim: true, maxlength: 1000 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

OrganisationSchema.index({ parentId: 1, kind: 1 });
OrganisationSchema.index({ path: 1 });
OrganisationSchema.index({ "members.userId": 1 });
OrganisationSchema.index({ "invites.tokenHash": 1 });
OrganisationSchema.index({ "brand.subdomain": 1 }, { unique: true, sparse: true });
OrganisationSchema.index({ "brand.customDomain": 1 }, { unique: true, sparse: true });

export type OrganisationRecord = InferSchemaType<typeof OrganisationSchema> & {
  _id: mongoose.Types.ObjectId;
};

export const NetworkOrganisation = (models.NetworkOrganisation ||
  model("NetworkOrganisation", OrganisationSchema)) as Model<OrganisationRecord>;
