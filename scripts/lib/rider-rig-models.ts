import type { RigFixtures } from "./rider-rig-fixtures";
import { RIG_COLLECTIONS } from "./rider-rig-fixtures";

/**
 * The Mongoose models behind each fixture list, and the checks that run before
 * anything is written: every document must pass its own schema, and every key
 * of the settings patch must be a path the settings model keeps (an unknown
 * one would be dropped without a word). Shared by the seed script and its test.
 */

type Doc = Record<string, unknown>;

interface RigDocument {
  validate(): Promise<unknown>;
  toObject(options?: Record<string, unknown>): Doc;
}

export interface RigModel {
  new (doc: Doc): RigDocument;
  collection: { bulkWrite(operations: Doc[]): Promise<unknown>; countDocuments(filter: Doc): Promise<number> };
}

export type RigModelName = (typeof RIG_COLLECTIONS)[number][0];
export type RigModels = Record<RigModelName, RigModel>;

/** Loaded on demand: the seed sets the database address before any of these read it. */
export async function loadRigModels(): Promise<RigModels> {
  const [user, location, profile, order, job, wallet, entry, handover, payout, application, document, invite, presence, notification] =
    await Promise.all([
      import("@/models/user.model"),
      import("@/models/inventory-location.model"),
      import("@/models/rider-profile.model"),
      import("@/models/order.model"),
      import("@/models/delivery-job.model"),
      import("@/models/rider-wallet.model"),
      import("@/models/rider-wallet-entry.model"),
      import("@/models/rider-cash-handover.model"),
      import("@/models/rider-payout.model"),
      import("@/models/rider-application.model"),
      import("@/models/rider-document.model"),
      import("@/models/rider-invite.model"),
      import("@/models/rider-presence.model"),
      import("@/models/notification.model"),
    ]);
  return {
    User: user.User,
    InventoryLocation: location.InventoryLocation,
    RiderProfile: profile.RiderProfile,
    Order: order.Order,
    DeliveryJob: job.DeliveryJob,
    RiderWallet: wallet.RiderWallet,
    RiderWalletEntry: entry.RiderWalletEntry,
    RiderCashHandover: handover.RiderCashHandover,
    RiderPayout: payout.RiderPayout,
    RiderApplication: application.RiderApplication,
    RiderDocument: document.RiderDocument,
    RiderInvite: invite.RiderInvite,
    RiderPresence: presence.RiderPresence,
    Notification: notification.Notification,
  } as unknown as RigModels;
}

/** What a document looks like once the model has cast it and filled its defaults: what is written. */
export async function storedForm(models: RigModels, name: RigModelName, doc: Doc): Promise<Doc> {
  const model = new models[name](doc);
  try {
    await model.validate();
  } catch (error) {
    throw new Error(`${name} ${String(doc._id)}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return model.toObject({ depopulate: true });
}

/** Every document that fails its schema, as one line each. Empty when all pass. */
export async function validateRigFixtures(fixtures: RigFixtures, models: RigModels): Promise<string[]> {
  const problems: string[] = [];
  for (const [name, key] of RIG_COLLECTIONS) {
    for (const doc of fixtures[key] as Doc[]) {
      try {
        await storedForm(models, name, doc);
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
      }
    }
  }
  return problems;
}

/** Settings paths the patch sets that the settings model does not keep. */
export function unknownSettingsPaths(patch: Doc, settingsSchema: { pathType(path: string): string }): string[] {
  return Object.keys(patch).filter((path) => settingsSchema.pathType(path) === "adhocOrUndefined");
}
