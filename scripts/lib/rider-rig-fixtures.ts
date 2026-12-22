import { createHash, createHmac } from "node:crypto";
import { Types } from "mongoose";
import { calculateRiderPay, failedAttemptPay, returnPay } from "@/lib/delivery/pay-engine";
import { stampRiderPayPlans } from "@/lib/delivery/pay-plan-versions";
import type { IRiderPayPlan } from "@/models/settings.model";

/**
 * What the Rider app is developed against: a small store whose riders,
 * applicants, jobs, wallets and documents are in every state the app draws.
 *
 * Pure. Nothing here reads or writes a database: `buildRiderRigFixtures` turns
 * what the runner found in the rig's database (the store's own vendor, an
 * administrator, a shopper, some products) and the password and two-step
 * material it hashed into the documents to store, and tests/rider-rig-fixtures
 * checks every one against its Mongoose schema. The runner is
 * `scripts/seed-rider-rig.ts`, which refuses anything but a throwaway database
 * on this machine.
 *
 * Every `_id` is derived from a label, so running the seed twice replaces its
 * own documents and makes no new ones. Amounts assume a two-decimal currency.
 */

type Doc = Record<string, unknown>;

export const RIG_PASSWORD = "Rider-Rig-2026!";
/** Every open job's delivery code (`DeliveryJob.otpHash` is sha256 of `${jobId}:${code}`). */
export const RIG_OTP_CODE = "4821";
export const RIG_RIDER_SCHEME = "storifyrider";
export const RIG_EMAIL_DOMAIN = "rig.storify.test";
/** The invitation links: `/{locale}/become-a-rider?invite={token}`. */
export const RIG_INVITE_TOKENS = {
  valid: "rig-invite-valid-0001-token",
  expired: "rig-invite-expired-0001-token",
  used: "rig-invite-used-0001-token-x",
} as const;
/** The two-step rider's TOTP key: the HMAC-SHA1 key is these characters as UTF-8; six digits, 30 seconds. */
export const RIG_TWO_FACTOR_SECRET = "rigtwostepsecretrigtwostepsecret1";
export const RIG_BACKUP_CODES = ["RIGAA-BACK1", "RIGAA-BACK2", "RIGAA-BACK3", "RIGAA-BACK4"] as const;

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/** A stable ObjectId for a label. */
export const rigId = (label: string) =>
  new Types.ObjectId(createHash("sha1").update(`rider-rig:${label}`).digest("hex").slice(0, 24));

/** `DeliveryJob.otpHash`: the code is salted with the job's own id (lib/delivery/otp.ts `otpHashFor`). */
export const rigOtpHash = (jobId: unknown, code: string) =>
  createHash("sha256").update(`${String(jobId)}:${code}`).digest("hex");

/** `RiderInvite.tokenHash` (lib/delivery/invites.ts `hashInviteToken`). */
export const rigInviteHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** A time-based one-time code (RFC 6238, SHA-1), as the two-step rider's authenticator makes it. */
export function rigTotp(secret: string, at: Date, digits = 6, period = 30): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at.getTime() / 1000 / period)));
  const mac = createHmac("sha1", Buffer.from(secret, "utf8")).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
  return String(code).padStart(digits, "0");
}

const money = (value: number) => Math.round(value * 100) / 100;

export interface RigProduct {
  _id: Types.ObjectId;
  name: string;
  sku: string;
  price: number;
  image?: string;
}

/** What the runner found in the database and made for the fixtures. */
export interface RigContext {
  now: Date;
  /** The store's currency (`Settings.general.defaultCurrency`). */
  currency: string;
  /** The store's own vendor: the parcels its riders carry are its. */
  ownVendorId: Types.ObjectId;
  /** Reviews applications, assigns jobs, receives cash. */
  adminId: Types.ObjectId;
  /** The shopper who "placed" the orders. */
  customerId: Types.ObjectId;
  products: RigProduct[];
  /** One hash for every account's password (`RIG_PASSWORD`). */
  passwordHash: string;
  /** `DeliveryJob.otpCipher` for a code, or nothing when the rig has no delivery key. */
  sealOtp?: (code: string) => Doc | undefined;
}

export interface RigAccount {
  email: string;
  role: "rider" | "customer";
  /** What the account is there to show. */
  purpose: string;
}

export interface RigFixtures {
  /** Dotted `$set` paths for `Settings` (the Rider app on, delivery on, a pay plan, zones…). */
  settings: Doc;
  users: Doc[];
  accounts: RigAccount[];
  locations: Doc[];
  riderProfiles: Doc[];
  riderDocuments: Doc[];
  applications: Doc[];
  invites: Doc[];
  orders: Doc[];
  jobs: Doc[];
  wallets: Doc[];
  walletEntries: Doc[];
  handovers: Doc[];
  payouts: Doc[];
  presences: Doc[];
  notifications: Doc[];
  /** The rider who has two-step verification: the runner stores their secret. */
  twoFactorUserId: Types.ObjectId;
}

/** Each fixture list and the Mongoose model that holds it, in the order they are written. */
export const RIG_COLLECTIONS = [
  ["User", "users"],
  ["InventoryLocation", "locations"],
  ["RiderProfile", "riderProfiles"],
  ["Order", "orders"],
  ["DeliveryJob", "jobs"],
  ["RiderWallet", "wallets"],
  ["RiderWalletEntry", "walletEntries"],
  ["RiderCashHandover", "handovers"],
  ["RiderPayout", "payouts"],
  ["RiderApplication", "applications"],
  ["RiderDocument", "riderDocuments"],
  ["RiderInvite", "invites"],
  ["RiderPresence", "presences"],
  ["Notification", "notifications"],
] as const satisfies ReadonlyArray<readonly [string, keyof RigFixtures]>;

const PLAN_ID = "plan-rig-standard";

const BRANCHES = {
  a: { name: "Rig Gulshan", address: "Road 11, Gulshan 1, Dhaka 1212", lat: 23.7925, lng: 90.4125 },
  b: { name: "Rig Uttara", address: "Sector 7, Uttara, Dhaka 1230", lat: 23.8759, lng: 90.3795 },
} as const;

type BranchKey = keyof typeof BRANCHES;

/** Two zones around the branches: a rider in the first covers Gulshan, in the second Uttara. */
const ZONES = [
  {
    id: "zone-gulshan",
    name: "Gulshan and Banani",
    branch: "a" as BranchKey,
    color: "#2065d1",
    priority: 10,
    polygon: [
      [23.775, 90.395],
      [23.775, 90.435],
      [23.81, 90.435],
      [23.81, 90.395],
    ],
  },
  {
    id: "zone-uttara",
    name: "Uttara",
    branch: "b" as BranchKey,
    color: "#e8590c",
    priority: 5,
    polygon: [
      [23.855, 90.36],
      [23.855, 90.41],
      [23.895, 90.41],
      [23.895, 90.36],
    ],
  },
];

export function buildRiderRigFixtures(ctx: RigContext): RigFixtures {
  const { now, currency } = ctx;
  const ago = (hours: number) => new Date(now.getTime() - hours * HOUR);
  const ahead = (days: number) => new Date(now.getTime() + days * DAY);
  const day = (date: Date) => date.toISOString().slice(0, 10);
  const email = (name: string) => `${name}@${RIG_EMAIL_DOMAIN}`;
  const branchId = { a: rigId("branch:a"), b: rigId("branch:b") };

  // ---- the pay plan every rider earns under, stamped as the settings save would
  const planData: Doc = {
    plans: [
      {
        id: PLAN_ID,
        name: "Rig standard",
        isDefault: true,
        fixed: 2,
        commissionPercent: 10,
        perKm: 0.4,
        includedKm: 2,
        minimum: 1.5,
        maximum: 15,
        distanceFallbackAmount: 3,
        failedAttemptPay: 1,
        returnPay: 1.5,
        targets: [
          { id: "target-day-5", period: "day", deliveries: 5, bonus: 5 },
          { id: "target-week-20", period: "week", deliveries: 20, bonus: 25 },
        ],
      },
    ],
  };
  stampRiderPayPlans(planData, [], new Date(now.getTime() - 30 * DAY));
  const plan = (planData.plans as Doc[])[0] as unknown as IRiderPayPlan;

  // ---- settings: the Rider app on, delivery on, the plan, tips, payouts, zones, maps
  const settings: Doc = {
    "mobileApp.rider.enabled": true,
    "mobileApp.rider.scheme": RIG_RIDER_SCHEME,
    "delivery.enabled": true,
    "delivery.createJobs": "manual",
    "delivery.autoAssign": false,
    "delivery.maxActiveJobsDefault": 6,
    "delivery.otpRequiredFor": "cod",
    "delivery.proofPhoto": "optional",
    "delivery.attemptsBeforeReturn": 2,
    "delivery.cashLimit": 300,
    "delivery.roadFactor": 1.3,
    "delivery.riderSeesCustomerPhone": true,
    "delivery.timeZone": "Asia/Dhaka",
    "delivery.zones": ZONES.map((zone) => ({
      id: zone.id,
      name: zone.name,
      branchId: String(branchId[zone.branch]),
      color: zone.color,
      priority: zone.priority,
      polygon: zone.polygon,
    })),
    "riderPay.plans": planData.plans,
    "riderPay.nettingDefault": false,
    "riderPay.payoutRequests": { enabled: true, minimum: 10 },
    "riderPay.scheduledPayouts": { frequency: "weekly", minimum: 5 },
    "riderPay.tips": { enabled: true, presets: [1, 2, 5], maximum: 50 },
    "riderOnboarding.enabled": true,
    "riderOnboarding.sources": { app: true, website: true, invite: true },
    "riderOnboarding.reapplyAfterDays": 30,
    "riderOnboarding.documentReminderDays": [30, 7],
    "riderOnboarding.documentRetentionDays": 90,
    "maps.provider": "osm",
    "maps.deliveryPin": "optional",
    "maps.liveTracking": "dispatch_and_customers",
    "maps.locationHistoryDays": 30,
  };

  // ---- branches, with the map points the app draws
  const locations: Doc[] = (Object.keys(BRANCHES) as BranchKey[]).map((key) => ({
    _id: branchId[key],
    vendorId: ctx.ownVendorId,
    name: BRANCHES[key].name,
    address: BRANCHES[key].address,
    isDefault: false,
    isActive: true,
    pickupEnabled: true,
    fulfillsOnlineOrders: true,
    geo: { type: "Point", coordinates: [BRANCHES[key].lng, BRANCHES[key].lat] },
    createdAt: ago(24 * 40),
    updatedAt: ago(24 * 40),
  }));

  // ---- people
  const users: Doc[] = [];
  const accounts: RigAccount[] = [];
  const person = (
    slug: string,
    name: string,
    role: "rider" | "customer",
    purpose: string,
    extra: Doc = {},
  ) => {
    const _id = rigId(`user:${slug}`);
    users.push({
      _id,
      name,
      email: email(slug),
      password: ctx.passwordHash,
      emailVerified: true,
      emailVerifiedAt: ago(24 * 30),
      role,
      roles: [role],
      status: "active",
      phone: `+88017${String(users.length + 1).padStart(8, "0")}`,
      twoFactorEnabled: false,
      createdAt: ago(24 * 30),
      updatedAt: ago(24 * 30),
      ...extra,
    });
    accounts.push({ email: email(slug), role, purpose });
    return _id;
  };

  const r1 = person("rider", "Rafi Ahmed", "rider", "Active rider on duty with a job in every state, a full wallet, a document about to expire");
  const r2 = person("rider.paused", "Pauline Paused", "rider", "Paused: an expired licence with a renewal waiting, so no duty and no new jobs");
  const r3 = person("rider.off", "Omar Off", "rider", "Access switched off: signs in, every rider endpoint answers ACCESS_OFF");
  const r4 = person("rider.2fa", "Tariq Twostep", "rider", "Two-step verification: sign in asks for a code", { twoFactorEnabled: true });
  const r5 = person("rider.new", "Nadia Newcomer", "rider", "Just approved from an application: no jobs, no wallet yet");
  const applicantDraft = person("applicant.draft", "Dilara Draft", "customer", "Applicant: draft, half filled in");
  const applicantSubmitted = person("applicant.submitted", "Sami Submitted", "customer", "Applicant: submitted, waiting for a reviewer");
  const applicantReview = person("applicant.review", "Ria Review", "customer", "Applicant: in review (from an invitation)");
  const applicantChanges = person("applicant.changes", "Chandan Changes", "customer", "Applicant: asked to fix an answer and a document");
  const applicantRejected = person("applicant.rejected", "Rubel Rejected", "customer", "Applicant: rejected, may apply again in 30 days");
  const applicantWithdrawn = person("applicant.withdrawn", "Wasim Withdrawn", "customer", "Applicant: withdrew an application");
  person("applicant.none", "Nafisa None", "customer", "Shopper who never applied: can start an application");

  // ---- the riders' delivery profiles
  const profile = (userId: Types.ObjectId, extra: Doc): Doc => ({
    _id: rigId(`profile:${String(userId)}`),
    userId,
    locationIds: [],
    zoneIds: [],
    onDuty: false,
    isActive: true,
    assignedBy: ctx.adminId,
    createdAt: ago(24 * 30),
    updatedAt: ago(24 * 30),
    ...extra,
  });
  const riderProfiles: Doc[] = [
    profile(r1, {
      vehicleType: "motorbike",
      numberPlate: "DHA-METRO-15-1234",
      locationIds: [String(branchId.a), String(branchId.b)],
      zoneIds: ZONES.map((zone) => zone.id),
      maxActiveJobs: 6,
      onDuty: true,
      payPlanId: PLAN_ID,
      cashLimit: 300,
      payoutAccount: { method: "bank_transfer", accountName: "Rafi Ahmed", accountNumber: "1234567890" },
      lastDeliveredAt: ago(20),
    }),
    profile(r2, {
      vehicleType: "car",
      numberPlate: "DHA-METRO-11-4321",
      locationIds: [String(branchId.a)],
      documentsPausedAt: ago(24 * 10),
      lastDeliveredAt: ago(24 * 12),
    }),
    profile(r3, { vehicleType: "bicycle", locationIds: [String(branchId.b)], isActive: false }),
    profile(r4, { vehicleType: "motorbike", numberPlate: "DHA-METRO-14-9090", locationIds: [String(branchId.a)] }),
    profile(r5, { vehicleType: "on_foot", locationIds: [String(branchId.a)], payPlanId: PLAN_ID }),
  ];

  // ---- documents the riders keep, with their expiry
  const file = (slug: string, name: string, expires: Date | undefined, uploadedHoursAgo: number): Doc => ({
    storageKey: `rider-documents/rig/${slug}`,
    fileName: name,
    mimeType: "image/jpeg",
    size: 184_320,
    ...(expires ? { expiresOn: expires } : {}),
    uploadedAt: ago(uploadedHoursAgo),
  });
  const riderDocument = (riderId: Types.ObjectId, key: string, label: string, neededForWork: boolean, current: Doc, extra: Doc = {}): Doc => ({
    _id: rigId(`document:${String(riderId)}:${key}`),
    riderId,
    key,
    label,
    current,
    neededForWork,
    remindedDays: [],
    history: [{ at: current.uploadedAt, event: "added" }],
    createdAt: current.uploadedAt,
    updatedAt: current.uploadedAt,
    ...extra,
  });
  const riderDocuments: Doc[] = [
    // r1: the licence runs out in six days (inside the 7-day reminder), the rest are fine
    riderDocument(r1, "drivingLicence", "Driving licence", true, file("r1-licence.jpg", "licence.jpg", ahead(6), 24 * 300), {
      remindedDays: [30],
      history: [
        { at: ago(24 * 300), event: "added" },
        { at: ago(24 * 24), event: "reminder", note: "30 days" },
      ],
    }),
    riderDocument(r1, "vehicleRegistration", "Vehicle registration", true, file("r1-registration.jpg", "registration.jpg", ahead(200), 24 * 300)),
    riderDocument(r1, "nationalId", "National ID", false, file("r1-id.jpg", "id.jpg", ahead(900), 24 * 300)),
    // r2: the licence expired and a renewal waits for a reviewer; the registration expired too
    riderDocument(r2, "drivingLicence", "Driving licence", true, file("r2-licence.jpg", "licence.jpg", ahead(-10), 24 * 400), {
      renewal: file("r2-licence-renewal.jpg", "licence-new.jpg", ahead(700), 5),
      remindedDays: [30, 7],
      expiredNotifiedAt: ago(24 * 10),
      history: [
        { at: ago(24 * 400), event: "added" },
        { at: ago(24 * 40), event: "reminder", note: "30 days" },
        { at: ago(24 * 17), event: "reminder", note: "7 days" },
        { at: ago(24 * 10), event: "expired" },
        { at: ago(5), event: "renewal_uploaded" },
      ],
    }),
    riderDocument(r2, "vehicleRegistration", "Vehicle registration", true, file("r2-registration.jpg", "registration.jpg", ahead(-3), 24 * 400), {
      remindedDays: [30, 7],
      expiredNotifiedAt: ago(24 * 3),
      history: [
        { at: ago(24 * 400), event: "added" },
        { at: ago(24 * 3), event: "expired" },
      ],
    }),
    riderDocument(r4, "drivingLicence", "Driving licence", true, file("r4-licence.jpg", "licence.jpg", ahead(500), 24 * 100)),
    riderDocument(r5, "drivingLicence", "Driving licence", true, file("r5-licence.jpg", "licence.jpg", ahead(365), 24 * 9)),
    riderDocument(r5, "vehicleRegistration", "Vehicle registration", true, file("r5-registration.jpg", "registration.jpg", ahead(365), 24 * 9)),
  ];

  // ---- applications, one in every status, and the invitations
  /** A complete set of answers to the default form, less the `left` ones and with `extra` over them. */
  const answersOf = (slug: string, extra: Doc = {}, left: string[] = []) => {
    const answers: Doc = {
      phone: "+8801711000001",
      dateOfBirth: "1996-03-14",
      address: "House 4, Road 2, Mohakhali, Dhaka",
      emergencyContactName: `${slug} family`,
      emergencyContactPhone: "+8801811000001",
      vehicleType: "motorbike",
      numberPlate: "DHA-METRO-15-0001",
      preferredBranch: String(branchId.a),
      preferredZones: ["zone-gulshan"],
      payoutMethod: "bank_transfer",
      payoutAccountName: slug,
      payoutAccountNumber: "9876543210",
      ...extra,
    };
    left.forEach((key) => delete answers[key]);
    return answers;
  };
  const appDocument = (slug: string, key: string, review: "pending" | "accepted" | "changes_requested", uploadedHoursAgo: number, extra: Doc = {}): Doc => {
    const withExpiry = key !== "photo";
    return {
      _id: rigId(`application-document:${slug}:${key}`),
      key,
      storageKey: `rider-documents/rig/application-${slug}-${key}.jpg`,
      fileName: `${key}.jpg`,
      mimeType: "image/jpeg",
      size: 152_000,
      ...(withExpiry ? { expiresOn: ahead(key === "nationalId" ? 1500 : 400) } : {}),
      neededForWork: key === "drivingLicence" || key === "vehicleRegistration",
      uploadedAt: ago(uploadedHoursAgo),
      review,
      ...extra,
    };
  };
  const allDocuments = (slug: string, review: "pending" | "accepted", hours: number) =>
    ["photo", "nationalId", "drivingLicence", "vehicleRegistration"].map((key) => appDocument(slug, key, review, hours));
  const application = (slug: string, userId: Types.ObjectId, extra: Doc): Doc => ({
    _id: rigId(`application:${slug}`),
    userId,
    source: "app",
    status: "draft",
    open: true,
    answers: {},
    documents: [],
    rounds: [],
    locale: "en",
    createdAt: ago(24 * 5),
    updatedAt: ago(24 * 5),
    ...extra,
  });
  const usedInvite = rigId("invite:used");

  const applications: Doc[] = [
    application("draft", applicantDraft, {
      status: "draft",
      answers: answersOf("Dilara", {}, ["address", "emergencyContactName", "emergencyContactPhone", "payoutAccountNumber"]),
      documents: [appDocument("draft", "photo", "pending", 20)],
      updatedAt: ago(20),
    }),
    application("submitted", applicantSubmitted, {
      source: "website",
      status: "submitted",
      answers: answersOf("Sami"),
      documents: allDocuments("submitted", "pending", 30),
      firstSubmittedAt: ago(28),
      submittedAt: ago(28),
      updatedAt: ago(28),
    }),
    application("review", applicantReview, {
      source: "invite",
      inviteId: usedInvite,
      status: "in_review",
      answers: answersOf("Ria"),
      documents: [
        appDocument("review", "photo", "accepted", 50),
        appDocument("review", "nationalId", "pending", 50),
        appDocument("review", "drivingLicence", "pending", 50),
        appDocument("review", "vehicleRegistration", "pending", 50),
      ],
      review: { by: ctx.adminId, at: ago(3) },
      firstSubmittedAt: ago(48),
      submittedAt: ago(48),
      updatedAt: ago(3),
    }),
    application("changes", applicantChanges, {
      status: "changes_needed",
      answers: answersOf("Chandan"),
      documents: [
        appDocument("changes", "photo", "accepted", 80),
        appDocument("changes", "nationalId", "accepted", 80),
        appDocument("changes", "drivingLicence", "changes_requested", 80, { reviewNote: "The licence photo is blurry: please take it again in good light." }),
        appDocument("changes", "vehicleRegistration", "accepted", 80),
      ],
      changes: {
        fields: [{ key: "address", note: "Please add the house and road number." }],
        documents: [{ key: "drivingLicence", note: "The licence photo is blurry: please take it again in good light." }],
        note: "Nearly there: two small things.",
        requestedAt: ago(26),
      },
      rounds: [
        {
          number: 1,
          decision: "changes_needed",
          at: ago(26),
          by: ctx.adminId,
          note: "Nearly there: two small things.",
          fields: [{ key: "address", note: "Please add the house and road number." }],
          documents: [{ key: "drivingLicence", note: "The licence photo is blurry: please take it again in good light." }],
        },
      ],
      firstSubmittedAt: ago(90),
      submittedAt: ago(90),
      updatedAt: ago(26),
    }),
    application("approved", r5, {
      status: "approved",
      open: false,
      answers: answersOf("Nadia", { vehicleType: "on_foot" }),
      documents: allDocuments("approved", "accepted", 24 * 10).map((document) => ({ ...document, review: "accepted" })),
      rounds: [{ number: 1, decision: "approved", at: ago(24 * 9), by: ctx.adminId, fields: [], documents: [] }],
      decision: {
        decision: "approved",
        by: ctx.adminId,
        at: ago(24 * 9),
        branchIds: [String(branchId.a)],
        zoneIds: [],
        payPlanId: PLAN_ID,
      },
      firstSubmittedAt: ago(24 * 12),
      submittedAt: ago(24 * 12),
      decidedAt: ago(24 * 9),
      updatedAt: ago(24 * 9),
    }),
    application("rejected", applicantRejected, {
      status: "rejected",
      open: false,
      answers: answersOf("Rubel"),
      documents: allDocuments("rejected", "pending", 24 * 6),
      rounds: [
        {
          number: 1,
          decision: "rejected",
          at: ago(24 * 4),
          by: ctx.adminId,
          reason: "The documents did not match the name on the application.",
          fields: [],
          documents: [],
        },
      ],
      decision: {
        decision: "rejected",
        by: ctx.adminId,
        at: ago(24 * 4),
        reason: "The documents did not match the name on the application.",
      },
      firstSubmittedAt: ago(24 * 6),
      submittedAt: ago(24 * 6),
      decidedAt: ago(24 * 4),
      reapplyAt: ahead(26),
      purgeAt: ahead(86),
      updatedAt: ago(24 * 4),
    }),
    application("withdrawn", applicantWithdrawn, {
      source: "website",
      status: "withdrawn",
      open: false,
      answers: answersOf("Wasim"),
      documents: allDocuments("withdrawn", "pending", 24 * 8),
      firstSubmittedAt: ago(24 * 8),
      submittedAt: ago(24 * 8),
      withdrawnAt: ago(24 * 7),
      purgeAt: ahead(83),
      updatedAt: ago(24 * 7),
    }),
  ];

  const invite = (slug: string, name: string, inviteEmail: string, token: string, extra: Doc): Doc => ({
    _id: rigId(`invite:${slug}`),
    name,
    email: inviteEmail,
    phone: "+8801911000001",
    branchId: String(branchId.a),
    payPlanId: PLAN_ID,
    tokenHash: rigInviteHash(token),
    createdBy: ctx.adminId,
    sentVia: ["email"],
    locale: "en",
    createdAt: ago(24 * 2),
    ...extra,
  });
  const invites: Doc[] = [
    invite("valid", "Iqbal Invited", email("invitee"), RIG_INVITE_TOKENS.valid, { expiresAt: ahead(5) }),
    invite("expired", "Ehsan Expired", email("invitee.expired"), RIG_INVITE_TOKENS.expired, { createdAt: ago(24 * 12), expiresAt: ago(24 * 5) }),
    invite("used", "Ria Review", email("applicant.review"), RIG_INVITE_TOKENS.used, {
      createdAt: ago(24 * 6),
      expiresAt: ahead(1),
      usedAt: ago(24 * 2),
      applicationId: rigId("application:review"),
    }),
  ];

  // ---- the shopper's parcels: an order and a job for each scenario
  const orders: Doc[] = [];
  const jobs: Doc[] = [];
  const walletEntries: Doc[] = [];
  const entriesOf = new Map<string, Doc[]>();

  const streets = [
    "House 12, Road 5, Block C, Banani",
    "Flat 4B, Road 27, Gulshan 1",
    "House 8, Road 3, Sector 11, Uttara",
    "Flat 2A, Road 90, Gulshan 2",
    "House 33, Road 14, Block E, Banani",
  ];
  const names = ["Sadia Rahman", "Tanvir Hasan", "Mim Chowdhury", "Farhan Kabir", "Lamia Sultana", "Imran Hossain"];
  const pins: Record<BranchKey, Array<{ lat: number; lng: number }>> = {
    a: [
      { lat: 23.7968, lng: 90.4174 },
      { lat: 23.7889, lng: 90.4061 },
      { lat: 23.8031, lng: 90.4243 },
    ],
    b: [
      { lat: 23.8712, lng: 90.3841 },
      { lat: 23.8805, lng: 90.3692 },
    ],
  };

  interface Scenario {
    key: string;
    /** Who has it. */
    rider?: Types.ObjectId;
    status: "unassigned" | "assigned" | "picked_up" | "failed_attempt" | "delivered" | "returned" | "cancelled";
    branch: BranchKey;
    cod: boolean;
    /** The shopper dropped a pin; otherwise the address was geocoded, or could not be (`unresolved`). */
    destination: "pin" | "geocoded" | "unresolved";
    items: Array<[name: string, price: number, quantity: number]>;
    shipping: number;
    tip?: number;
    distanceKm?: number;
    distanceSource?: "road" | "straight_line";
    /** Hours ago. */
    created: number;
    assigned?: number;
    pickedUp?: number;
    delivered?: number;
    returned?: number;
    cancelled?: number;
    attempts?: Array<{ hoursAgo: number; reason: string; note?: string; retryInHours?: number }>;
    /** Cash handed in against the job, of what was collected. */
    settled?: number;
    /** The order was called off while the rider holds the parcel. */
    orderCancelledWhileHeld?: boolean;
    recipient?: string;
    proofPhoto?: boolean;
  }

  const scenarios: Scenario[] = [
    { key: "j01", status: "unassigned", branch: "a", cod: true, destination: "pin", items: [["Linen shirt", 30, 1], ["Canvas belt", 15, 1]], shipping: 5, distanceKm: 3.2, distanceSource: "road", created: 2 },
    { key: "j02", status: "unassigned", branch: "b", cod: false, destination: "geocoded", items: [["Standing desk lamp", 80, 1]], shipping: 6, distanceKm: 5.5, distanceSource: "straight_line", created: 3 },
    { key: "j03", rider: r1, status: "assigned", branch: "a", cod: true, destination: "pin", items: [["Cotton socks", 25, 2]], shipping: 5, distanceKm: 2.4, distanceSource: "road", created: 4, assigned: 1.5 },
    { key: "j04", rider: r1, status: "assigned", branch: "a", cod: false, destination: "pin", items: [["Leather wallet", 60, 1]], shipping: 5, tip: 3, distanceKm: 6.1, distanceSource: "road", created: 5, assigned: 1 },
    { key: "j05", rider: r1, status: "picked_up", branch: "b", cod: true, destination: "unresolved", items: [["Ceramic mug set", 33, 1]], shipping: 5, created: 6, assigned: 3, pickedUp: 0.7 },
    { key: "j06", rider: r1, status: "picked_up", branch: "a", cod: false, destination: "pin", items: [["Wireless headphones", 120, 1]], shipping: 8, distanceKm: 4, distanceSource: "road", created: 7, assigned: 4, pickedUp: 0.4 },
    { key: "j07", rider: r1, status: "failed_attempt", branch: "a", cod: true, destination: "pin", items: [["Yoga mat", 46, 1]], shipping: 5, distanceKm: 3.8, distanceSource: "road", created: 9, assigned: 7, pickedUp: 5, attempts: [{ hoursAgo: 3, reason: "customer_unreachable", note: "Phone switched off", retryInHours: 1 }] },
    { key: "j08", rider: r1, status: "picked_up", branch: "a", cod: true, destination: "pin", items: [["Table fan", 22, 2]], shipping: 5, distanceKm: 7.2, distanceSource: "road", created: 10, assigned: 8, pickedUp: 2, orderCancelledWhileHeld: true, cancelled: 1 },
    { key: "j09", rider: r1, status: "delivered", branch: "a", cod: true, destination: "pin", items: [["Running shoes", 62, 1]], shipping: 10, distanceKm: 3, distanceSource: "road", created: 26, assigned: 24, pickedUp: 22, delivered: 20, recipient: "Sadia Rahman" },
    { key: "j10", rider: r1, status: "delivered", branch: "b", cod: false, destination: "pin", items: [["Espresso machine", 150, 1]], shipping: 8, tip: 4, distanceKm: 8.4, distanceSource: "road", created: 28, assigned: 26, pickedUp: 24, delivered: 22, recipient: "Mim Chowdhury", proofPhoto: true },
    { key: "j11", rider: r1, status: "delivered", branch: "a", cod: true, destination: "geocoded", items: [["Scented candle", 35, 1]], shipping: 5, distanceKm: 2.1, distanceSource: "straight_line", created: 24 * 10 + 4, assigned: 24 * 10 + 3, pickedUp: 24 * 10 + 2, delivered: 24 * 10, settled: 40, recipient: "Farhan Kabir" },
    { key: "j12", rider: r1, status: "returned", branch: "a", cod: true, destination: "pin", items: [["Desk organiser", 50, 1]], shipping: 5, distanceKm: 4.4, distanceSource: "road", created: 24 * 3 + 9, assigned: 24 * 3 + 8, pickedUp: 24 * 3 + 6, returned: 24 * 3, attempts: [{ hoursAgo: 24 * 3 + 4, reason: "wrong_address", note: "No such house on the road" }, { hoursAgo: 24 * 3 + 2, reason: "refused" }] },
    { key: "j13", rider: r1, status: "cancelled", branch: "b", cod: false, destination: "pin", items: [["Throw pillow", 90, 1]], shipping: 6, distanceKm: 5, distanceSource: "road", created: 12, assigned: 9, cancelled: 6 },
    { key: "j14", rider: r2, status: "delivered", branch: "a", cod: true, destination: "pin", items: [["Notebook set", 25, 1]], shipping: 5, distanceKm: 2, distanceSource: "road", created: 24 * 12 + 4, assigned: 24 * 12 + 3, pickedUp: 24 * 12 + 2, delivered: 24 * 12, recipient: "Imran Hossain" },
    { key: "j15", rider: r1, status: "delivered", branch: "a", cod: true, destination: "geocoded", items: [["Phone case", 7, 1]], shipping: 5, distanceKm: 1.2, distanceSource: "straight_line", created: 24 * 12 + 4, assigned: 24 * 12 + 3, pickedUp: 24 * 12 + 2, delivered: 24 * 12, settled: 12, recipient: "Lamia Sultana" },
  ];

  const addEntry = (riderId: Types.ObjectId, entry: Doc) => {
    const row: Doc = { _id: rigId(`entry:${String(entry.key)}`), riderId, currency, earningsDelta: 0, cashHeldDelta: 0, ...entry };
    walletEntries.push(row);
    const list = entriesOf.get(String(riderId)) ?? [];
    list.push(row);
    entriesOf.set(String(riderId), list);
    return row;
  };

  const jobIds: Record<string, Types.ObjectId> = {};
  scenarios.forEach((scenario, index) => {
    const number = index + 1;
    const orderId = rigId(`order:${scenario.key}`);
    const subOrderId = rigId(`suborder:${scenario.key}`);
    const jobId = rigId(`job:${scenario.key}`);
    jobIds[scenario.key] = jobId;
    const orderNumber = `RIG${String(number).padStart(6, "0")}`;
    const pinPoint = pins[scenario.branch][index % pins[scenario.branch].length]!;
    const street = streets[index % streets.length]!;
    const customer = names[index % names.length]!;
    const phone = `+88018${String(number).padStart(8, "0")}`;

    const products = ctx.products;
    const items = scenario.items.map(([name, price, quantity], line) => {
      const product = products[(index + line) % products.length]!;
      return {
        productId: product._id,
        vendorId: ctx.ownVendorId,
        name,
        sku: `${product.sku}-RIG${number}${line}`,
        price,
        quantity,
        ...(product.image ? { image: product.image } : {}),
      };
    });
    const subtotal = money(items.reduce((sum, item) => sum + item.price * item.quantity, 0));
    const tip = scenario.tip ?? 0;
    const total = money(subtotal + scenario.shipping + tip);
    const amountDue = scenario.cod ? total : 0;
    const created = ago(scenario.created);
    const cancelled = scenario.status === "cancelled" || scenario.orderCancelledWhileHeld;
    const delivered = scenario.status === "delivered";
    const shipped = ["picked_up", "failed_attempt", "delivered"].includes(scenario.status);
    const subStatus = cancelled ? "cancelled" : delivered ? "delivered" : shipped ? "shipped" : "processing";
    const tipPaid = delivered && tip > 0;
    const billingAddress = {
      fullName: customer,
      firstName: customer.split(" ")[0],
      lastName: customer.split(" ").slice(1).join(" "),
      street,
      city: "Dhaka",
      state: "Dhaka",
      postalCode: "1212",
      country: "Bangladesh",
      phone,
    };
    const shippingAddress = scenario.destination === "pin" ? { ...billingAddress, pin: pinPoint } : billingAddress;
    // Cash on delivery is paid when the rider hands the parcel over.
    const paid = !scenario.cod || delivered;
    const paidAt = scenario.cod ? (delivered ? ago(scenario.delivered!) : undefined) : created;

    orders.push({
      _id: orderId,
      orderNumber,
      customerId: ctx.customerId,
      items,
      subOrders: [
        {
          _id: subOrderId,
          vendorId: ctx.ownVendorId,
          items,
          subtotal,
          commission: 0,
          vendorEarnings: subtotal,
          shippingCost: scenario.shipping,
          status: subStatus,
          paymentStatus: paid ? "paid" : "pending",
          ...(paidAt ? { paidAt } : {}),
          ...(scenario.cod ? { codCollectedBy: "platform" } : {}),
          ...(shipped || delivered ? { shippedAt: ago(scenario.pickedUp ?? scenario.created) } : {}),
          ...(delivered ? { deliveredAt: ago(scenario.delivered!), deliveryAttestedBy: "rider" } : {}),
          inventoryReserved: false,
          payoutStatus: "unpaid",
          ...(tip > 0 ? { tip, ...(tipPaid ? { tipPaidAt: ago(scenario.delivered!) } : {}) } : {}),
        },
      ],
      shippingAddress,
      billingAddress,
      paymentMethod: scenario.cod ? "cod" : "stripe",
      paymentStatus: paid ? "paid" : "pending",
      currency,
      subtotal,
      shippingCost: scenario.shipping,
      tax: 0,
      discount: 0,
      total,
      ...(tip > 0 ? { tip, ...(tipPaid ? {} : { tipHeld: true }) } : {}),
      ...(paidAt ? { paidAt } : {}),
      channel: "online",
      status: cancelled ? "cancelled" : delivered ? "delivered" : shipped ? "shipped" : "processing",
      processingAt: created,
      ...(shipped || delivered ? { shippedAt: ago(scenario.pickedUp ?? scenario.created) } : {}),
      ...(delivered ? { deliveredAt: ago(scenario.delivered!) } : {}),
      ...(cancelled ? { cancelledAt: ago(scenario.cancelled ?? scenario.created) } : {}),
      createdAt: created,
      updatedAt: ago(Math.min(scenario.created, scenario.delivered ?? scenario.created)),
    });

    // ---- the job
    const destination =
      scenario.destination === "pin"
        ? { lat: pinPoint.lat, lng: pinPoint.lng, source: "pin", addressText: `${street}, Dhaka` }
        : scenario.destination === "geocoded"
          ? { lat: pinPoint.lat + 0.001, lng: pinPoint.lng - 0.001, source: "geocoded", addressText: `${street}, Dhaka` }
          : { source: "unresolved", addressText: `${street}, Dhaka` };

    const attempts = (scenario.attempts ?? []).map((attempt) => ({
      at: ago(attempt.hoursAgo),
      reason: attempt.reason,
      ...(attempt.note ? { note: attempt.note } : {}),
      ...(attempt.retryInHours !== undefined ? { retryAt: new Date(now.getTime() + attempt.retryInHours * HOUR) } : {}),
    }));

    const history: Doc[] = [{ at: created, event: "created" }];
    if (scenario.assigned !== undefined) history.push({ at: ago(scenario.assigned), event: "assigned", by: ctx.adminId });
    if (scenario.pickedUp !== undefined) history.push({ at: ago(scenario.pickedUp), event: "picked_up", by: scenario.rider });
    attempts.forEach((attempt) =>
      history.push({ at: attempt.at, event: "attempt_failed", by: scenario.rider, ...(attempt.note ? { note: attempt.note } : {}) }),
    );
    if (scenario.delivered !== undefined) history.push({ at: ago(scenario.delivered), event: "delivered", by: scenario.rider });
    if (scenario.returned !== undefined) history.push({ at: ago(scenario.returned), event: "returned", by: scenario.rider });
    if (scenario.status === "cancelled") history.push({ at: ago(scenario.cancelled!), event: "cancelled" });
    history.sort((a, b) => (a.at as Date).getTime() - (b.at as Date).getTime());

    // A parcel in the rider's hands has a code the customer was sent.
    const sealed = ["picked_up", "failed_attempt"].includes(scenario.status);
    const otpCipher = sealed ? ctx.sealOtp?.(RIG_OTP_CODE) : undefined;
    const pay =
      delivered
        ? calculateRiderPay(plan, { distanceKm: scenario.distanceKm, deliveryCharge: scenario.shipping, orderValue: subtotal, currency })
        : undefined;

    jobs.push({
      _id: jobId,
      orderId,
      orderNumber,
      subOrderId,
      subOrderIndex: 0,
      vendorId: ctx.ownVendorId,
      book: "own",
      branchId: branchId[scenario.branch],
      branchName: BRANCHES[scenario.branch].name,
      ...(scenario.rider ? { riderId: scenario.rider } : {}),
      status: scenario.status,
      destination,
      ...(scenario.distanceKm !== undefined ? { distanceKm: scenario.distanceKm, distanceSource: scenario.distanceSource } : {}),
      amountDue,
      currency,
      ...(delivered && scenario.cod ? { cashCollected: amountDue } : {}),
      ...(sealed ? { otpHash: rigOtpHash(jobId, RIG_OTP_CODE), ...(otpCipher ? { otpCipher } : {}) } : {}),
      otpAttempts: 0,
      otpResendCount: 0,
      attempts,
      attemptLimit: 2,
      ...(delivered
        ? {
            proof: {
              recipientName: scenario.recipient,
              note: "Handed over at the door",
              ...(scenario.proofPhoto ? { photoAt: ago(scenario.delivered!) } : {}),
            },
          }
        : {}),
      ...(pay
        ? {
            pay: {
              amount: pay.total,
              currency,
              planId: PLAN_ID,
              planVersion: plan.updatedAt,
              breakdown: { fixed: pay.fixed, commission: pay.commission, distance: pay.distance },
              book: "own",
            },
          }
        : {}),
      zoneId: scenario.branch === "a" ? "zone-gulshan" : "zone-uttara",
      zoneName: scenario.branch === "a" ? "Gulshan and Banani" : "Uttara",
      cashSettled: scenario.settled ?? 0,
      history,
      ...(scenario.assigned !== undefined ? { assignedAt: ago(scenario.assigned), assignedBy: ctx.adminId } : {}),
      ...(scenario.pickedUp !== undefined ? { pickedUpAt: ago(scenario.pickedUp) } : {}),
      ...(scenario.delivered !== undefined ? { deliveredAt: ago(scenario.delivered) } : {}),
      ...(scenario.returned !== undefined ? { returnedAt: ago(scenario.returned) } : {}),
      ...(scenario.status === "cancelled" ? { cancelledAt: ago(scenario.cancelled!) } : {}),
      createdAt: created,
      updatedAt: ago(Math.min(...[scenario.created, scenario.assigned, scenario.pickedUp, scenario.delivered, scenario.returned, scenario.cancelled].filter((value): value is number => value !== undefined))),
    });

    // ---- what a delivery, a failed attempt and a return put in the wallet
    if (scenario.rider && delivered && pay) {
      const at = ago(scenario.delivered!);
      addEntry(scenario.rider, {
        type: "delivery_pay",
        amount: pay.total,
        earningsDelta: pay.total,
        book: "own",
        jobId,
        orderId,
        plan: { id: PLAN_ID, version: plan.updatedAt, breakdown: { fixed: pay.fixed, commission: pay.commission, distance: pay.distance } },
        key: `rider-wallet:${String(jobId)}:pay`,
        createdAt: at,
      });
      if (scenario.cod) {
        addEntry(scenario.rider, {
          type: "cash_collected",
          amount: amountDue,
          cashHeldDelta: amountDue,
          jobId,
          orderId,
          key: `rider-wallet:${String(jobId)}:cash`,
          createdAt: at,
        });
      }
      if (tipPaid) {
        addEntry(scenario.rider, {
          type: "tip",
          amount: tip,
          earningsDelta: tip,
          book: "own",
          jobId,
          orderId,
          key: `rider-wallet:${String(jobId)}:tip`,
          createdAt: at,
        });
      }
    }
    if (scenario.rider && scenario.status === "returned") {
      attempts.forEach((attempt, attemptIndex) => {
        const amount = failedAttemptPay(plan, currency);
        if (amount > 0) {
          addEntry(scenario.rider!, {
            type: "attempt_pay",
            amount,
            earningsDelta: amount,
            book: "own",
            jobId,
            orderId,
            key: `rider-wallet:${String(jobId)}:attempt:${attemptIndex + 1}`,
            createdAt: attempt.at,
          });
        }
      });
      const amount = returnPay(plan, currency);
      if (amount > 0) {
        addEntry(scenario.rider, {
          type: "return_pay",
          amount,
          earningsDelta: amount,
          book: "own",
          jobId,
          orderId,
          key: `rider-wallet:${String(jobId)}:return`,
          createdAt: ago(scenario.returned!),
        });
      }
    }
  });

  // ---- one handover, a write-off, a bonus, a deduction, a salary and two payouts
  const handoverId = rigId("handover:h1");
  const j11 = jobIds.j11!;
  const j15 = jobIds.j15!;
  const handovers: Doc[] = [
    {
      _id: handoverId,
      riderId: r1,
      amount: 40,
      currency,
      jobIds: [j11],
      receivedBy: ctx.adminId,
      heldBefore: 40,
      shortage: 0,
      branchId: branchId.a,
      note: "Counted at the Gulshan counter",
      createdAt: ago(24 * 9),
    },
  ];
  addEntry(r1, { type: "cash_handed_in", amount: 40, cashHeldDelta: -40, handoverId, jobId: j11, key: `rider-wallet:${String(handoverId)}:handed-in`, createdAt: ago(24 * 9), recordedBy: ctx.adminId });
  addEntry(r1, { type: "shortage_written_off", amount: 12, cashHeldDelta: -12, jobId: j15, note: "Customer paid the rider short; written off after review", key: "rider-wallet:adjust:rig-writeoff:own", createdAt: ago(24 * 11), recordedBy: ctx.adminId });
  addEntry(r1, { type: "bonus", amount: 5, earningsDelta: 5, book: "own", note: "Weekend target reached", key: "rider-wallet:adjust:rig-bonus:own", createdAt: ago(24 * 8), recordedBy: ctx.adminId });
  addEntry(r1, { type: "deduction", amount: 2, earningsDelta: -2, book: "own", note: "Damaged delivery bag", key: "rider-wallet:adjust:rig-deduction:own", createdAt: ago(24 * 8 - 1), recordedBy: ctx.adminId });
  addEntry(r1, { type: "salary", amount: 30, earningsDelta: 30, book: "own", note: "Monthly salary", key: `rider-wallet:salary:${String(r1)}:rig-month`, createdAt: ago(24 * 7) });

  const payoutOf = (slug: string, number: string, extra: Doc): Doc => ({
    _id: rigId(`payout:${slug}`),
    number,
    riderId: r1,
    currency,
    source: "store",
    history: [],
    createdAt: ago(24 * 6),
    updatedAt: ago(24 * 6),
    ...extra,
  });
  const p1 = payoutOf("p1", "RP-990001", {
    amount: 20,
    status: "paid",
    method: "bank_transfer",
    reference: "TRX-RIG-0001",
    bookSplit: { own: 20, marketplace: 0 },
    requestedAt: ago(24 * 7),
    approvedAt: ago(24 * 6),
    approvedBy: ctx.adminId,
    paidAt: ago(24 * 6),
    paidBy: ctx.adminId,
    source: "rider_request",
    history: [
      { at: ago(24 * 7), status: "requested" },
      { at: ago(24 * 6), status: "pending", by: ctx.adminId },
      { at: ago(24 * 6), status: "paid", by: ctx.adminId },
    ],
  });
  const p2 = payoutOf("p2", "RP-990002", {
    amount: 10,
    status: "failed",
    method: "mobile_wallet",
    reference: "MW-RIG-77",
    bookSplit: { own: 10, marketplace: 0 },
    paidAt: ago(24 * 5),
    paidBy: ctx.adminId,
    failedAt: ago(24 * 4),
    failureReason: "The wallet number was not found",
    history: [
      { at: ago(24 * 5), status: "pending", by: ctx.adminId },
      { at: ago(24 * 5), status: "paid", by: ctx.adminId },
      { at: ago(24 * 4), status: "failed", by: ctx.adminId, note: "The wallet number was not found" },
    ],
    createdAt: ago(24 * 5),
    updatedAt: ago(24 * 4),
  });
  const p3 = payoutOf("p3", "RP-990003", {
    amount: 15,
    status: "requested",
    source: "rider_request",
    note: "For the bike service",
    requestedAt: ago(10),
    history: [{ at: ago(10), status: "requested" }],
    createdAt: ago(10),
    updatedAt: ago(10),
  });
  const p4 = payoutOf("p4", "RP-990004", {
    amount: 8,
    status: "pending",
    source: "schedule",
    scheduleKey: "weekly:rig-week",
    history: [{ at: ago(30), status: "pending" }],
    createdAt: ago(30),
    updatedAt: ago(30),
  });
  const p5 = payoutOf("p5", "RP-990005", {
    amount: 12,
    status: "cancelled",
    source: "rider_request",
    requestedAt: ago(24 * 14),
    cancelledAt: ago(24 * 14 - 2),
    cancelledBy: r1,
    history: [
      { at: ago(24 * 14), status: "requested" },
      { at: ago(24 * 14 - 2), status: "cancelled", by: r1 },
    ],
    createdAt: ago(24 * 14),
    updatedAt: ago(24 * 14 - 2),
  });
  const payouts: Doc[] = [p1, p2, p3, p4, p5];
  addEntry(r1, { type: "payout", amount: 20, earningsDelta: -20, book: "own", payoutId: p1._id, key: `rider-wallet:payout:${String(p1._id)}:own`, createdAt: ago(24 * 6), recordedBy: ctx.adminId });
  addEntry(r1, { type: "payout", amount: 10, earningsDelta: -10, book: "own", payoutId: p2._id, key: `rider-wallet:payout:${String(p2._id)}:own`, createdAt: ago(24 * 5), recordedBy: ctx.adminId });
  addEntry(r1, { type: "payout_reversed", amount: 10, earningsDelta: 10, book: "own", payoutId: p2._id, note: "The payout did not arrive", key: `rider-wallet:payout:${String(p2._id)}:own:reversed`, createdAt: ago(24 * 4), recordedBy: ctx.adminId });

  // ---- wallets: the sums of the entries, which is what the cache must equal
  const walletOf = (riderId: Types.ObjectId): Doc | undefined => {
    const entries = entriesOf.get(String(riderId));
    if (!entries?.length) return undefined;
    const earnings = money(entries.reduce((sum, entry) => sum + (entry.earningsDelta as number), 0));
    const cashHeld = money(entries.reduce((sum, entry) => sum + (entry.cashHeldDelta as number), 0));
    return {
      _id: rigId(`wallet:${String(riderId)}`),
      riderId,
      earnings,
      earningsByBook: { own: earnings, marketplace: 0 },
      cashHeld,
      currency,
      createdAt: ago(24 * 30),
      updatedAt: ago(1),
    };
  };
  const wallets = [walletOf(r1), walletOf(r2)].filter((wallet): wallet is Doc => Boolean(wallet));

  // ---- where the on-duty rider is right now
  const presences: Doc[] = [
    { _id: rigId("presence:r1"), riderId: r1, lat: 23.7961, lng: 90.4153, accuracy: 8, speed: 5.5, heading: 120, at: new Date(now.getTime() - 20_000), receivedAt: new Date(now.getTime() - 19_000) },
  ];

  // ---- the notifications each person has (the Rider app's own: links under /rider)
  const notice = (slug: string, userId: Types.ObjectId, type: string, title: string, message: string, link: string, hoursAgo: number, isRead: boolean): Doc => ({
    _id: rigId(`notification:${slug}`),
    userId: String(userId),
    type,
    title,
    message,
    link,
    isRead,
    isArchived: false,
    createdAt: ago(hoursAgo),
    updatedAt: ago(hoursAgo),
  });
  const notifications: Doc[] = [
    notice("r1-assigned", r1, "delivery_job", "New delivery assigned", `Order ${"RIG000004"} was assigned to you at Rig Gulshan.`, `/rider/jobs/${String(jobIds.j04)}`, 1, false),
    notice("r1-cancelled", r1, "delivery_job", "Bring this parcel back", `Order ${"RIG000008"} was cancelled while you have the parcel.`, `/rider/jobs/${String(jobIds.j08)}`, 1, false),
    notice("r1-payout", r1, "delivery_job", "Payout paid", "Your payout RP-990001 of 20.00 was paid.", "/rider/payouts", 24 * 6, true),
    notice("r1-document", r1, "rider_document", "Driving licence expires soon", `Your Driving licence expires on ${day(ahead(6))}. Upload the renewed one in the Rider app before then.`, "/rider/documents", 12, false),
    notice("r2-document", r2, "rider_document", "Driving licence has expired", `Your Driving licence expired on ${day(ahead(-10))}. You cannot go on duty or get new jobs until you upload the renewed one and we accept it.`, "/rider/documents", 24 * 10, true),
    notice("r5-approved", r5, "rider_application", "Your application was approved", "Welcome, Nadia! Your rider application was approved. Sign in to the Rider app to go on duty.", "/rider/application", 24 * 9, true),
    notice("submitted-received", applicantSubmitted, "rider_application", "We received your application", "Thanks Sami, your application is with our team. We will tell you as soon as it has been reviewed.", "/rider/application", 28, false),
    notice("changes-needed", applicantChanges, "rider_application", "Your application needs a few changes", "Please fix Address, Driving licence in your rider application and send it again. Our note: Nearly there: two small things.", "/rider/application", 26, false),
    notice("rejected", applicantRejected, "rider_application", "About your rider application", `Thank you for applying, Rubel. We are not able to take your application forward. The documents did not match the name on the application. You are welcome to apply again from ${day(ahead(26))}.`, "/rider/application", 24 * 4, true),
  ];

  return {
    settings,
    users,
    accounts,
    locations,
    riderProfiles,
    riderDocuments,
    applications,
    invites,
    orders,
    jobs,
    wallets,
    walletEntries,
    handovers,
    payouts,
    presences,
    notifications,
    twoFactorUserId: r4,
  };
}
