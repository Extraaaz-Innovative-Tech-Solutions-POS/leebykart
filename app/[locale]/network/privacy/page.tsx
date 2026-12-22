import { setRequestLocale } from "next-intl/server";
import { connectDB } from "@/lib/db";
import { brandForOrganisation } from "@/lib/extraaaz/branding";

export const metadata = { title: "App privacy policy" };

/**
 * The privacy policy the Shopify listing and the WooCommerce plugin link to.
 * Leebykart supplies the final legal copy; this states what the app does.
 */
export default async function NetworkPrivacyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  await connectDB();
  const brand = await brandForOrganisation(null);
  const contact = brand.supportEmail || process.env.EXTRAAAZ_SUPPORT_EMAIL || "the support address on our website";
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4 text-sm leading-6 md:p-8">
      <h1 className="text-2xl font-semibold">{brand.name} store app: privacy policy</h1>
      <p>
        This policy covers the {brand.name} app for Shopify and the {brand.name} plugin for WooCommerce, which connect a seller&apos;s store to the{" "}
        {brand.name} supplier network so network products can be listed, sold, fulfilled and tracked.
      </p>
      <h2 className="text-lg font-semibold">What the app reads and stores</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>Products you publish from the network: titles, prices, stock and the link between your store product and the network listing.</li>
        <li>
          Orders that contain network products: order number, line items, amounts, payment method, and the customer&apos;s name, phone, email
          and delivery address, which the courier needs to deliver the parcel.
        </li>
        <li>Fulfilment and tracking details the app writes back to your store.</li>
        <li>An access token for your store, stored encrypted, and the time of the last successful sync.</li>
      </ul>
      <h2 className="text-lg font-semibold">How it is used</h2>
      <p>
        Customer details are used only to fulfil and deliver the order, handle failed deliveries and returns, and keep the tax invoice and
        accounting records the law requires. They are shared with the supplier dispatching the order and the courier carrying it, and with no
        one else. They are not used for marketing and are not sold.
      </p>
      <h2 className="text-lg font-semibold">Retention and deletion</h2>
      <p>
        When you uninstall the app, its access to your store ends and the connection is removed. On Shopify&apos;s customer and shop redaction
        requests, the customer&apos;s name, email, phone and street address are erased from network orders; amounts, invoice numbers and the
        delivery pincode are kept because GST and accounting rules require them. Customer data requests are answered within 30 days.
      </p>
      <h2 className="text-lg font-semibold">Contact</h2>
      <p>Questions or data requests: {contact}.</p>
    </main>
  );
}
