import mongoose, { Schema, type Document, type Model } from "mongoose";

/**
 * The shopper app's storefront settings (Online Store → Mobile App): one
 * document, apart from the store's `settings` singleton, which nearly every
 * website request reads — the app's settings add nothing to those reads.
 *
 * Each part is stored as given and normalized on read by its own module
 * (lib/app-storefront/*), as the settings document's storefront parts are.
 * The app's pages live with the website's in `store_pages`.
 */
interface IAppStorefront extends Document {
  key: string;
  theme?: unknown;
  navigation?: unknown;
  checkout?: unknown;
  updatedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AppStorefrontSchema = new Schema<IAppStorefront>(
  {
    key: { type: String, required: true, unique: true, default: "singleton" },
    theme: { type: Schema.Types.Mixed },
    navigation: { type: Schema.Types.Mixed },
    checkout: { type: Schema.Types.Mixed },
    updatedBy: { type: String },
  },
  { timestamps: true, collection: "app_storefront", minimize: false },
);

export const APP_STOREFRONT_KEY = "singleton";

export const AppStorefront: Model<IAppStorefront> =
  (mongoose.models.AppStorefront as Model<IAppStorefront>) ||
  mongoose.model<IAppStorefront>("AppStorefront", AppStorefrontSchema);
