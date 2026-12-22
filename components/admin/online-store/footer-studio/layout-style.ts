import {
  ArrowUpToLine,
  AtSign,
  Coins,
  Copyright,
  CreditCard,
  Image as ImageIcon,
  ImagePlus,
  Languages,
  Link2,
  Mail,
  MapPin,
  Share2,
  Type,
  type LucideIcon,
} from "lucide-react";
import type { FooterItemKind } from "@/lib/site-config/footer-layout";

/**
 * The palette, as DATA. One array drives the drawer chip, the canvas chip
 * and the drag overlay, so a kind cannot gain an icon in one place and keep
 * the old one in another — the header's own arrangement, for the same
 * reason.
 */
export interface FooterItemMeta {
  type: FooterItemKind;
  /** English fallback; the studio looks up a translation over this. */
  label: string;
  icon: LucideIcon;
}

export const FOOTER_ITEM_META: FooterItemMeta[] = [
  { type: "brand", label: "Logo", icon: ImageIcon },
  { type: "text", label: "Text", icon: Type },
  { type: "links", label: "Link column", icon: Link2 },
  { type: "contact", label: "Contact", icon: AtSign },
  { type: "social", label: "Social", icon: Share2 },
  { type: "payments", label: "Payment marks", icon: CreditCard },
  { type: "copyright", label: "Copyright", icon: Copyright },
  { type: "image", label: "Image", icon: ImagePlus },
  { type: "newsletter", label: "Newsletter", icon: Mail },
  { type: "addresses", label: "Addresses", icon: MapPin },
  { type: "language", label: "Language", icon: Languages },
  { type: "currency", label: "Currency", icon: Coins },
  { type: "backToTop", label: "Back to top", icon: ArrowUpToLine },
];

/** Falls back to the first entry rather than throwing, as the header's does. */
export function footerItemMeta(type: FooterItemKind): FooterItemMeta {
  return FOOTER_ITEM_META.find((meta) => meta.type === type) ?? FOOTER_ITEM_META[0];
}

/** A one-line description of an item, for the canvas chip's subtitle. */
export function footerItemSummary(item: { type: FooterItemKind } & Record<string, unknown>): string {
  switch (item.type) {
    case "text":
      return typeof item.text === "string" && item.text.trim()
        ? item.text.trim().slice(0, 40)
        : "Store description";
    case "links": {
      const title = typeof item.title === "string" ? item.title.trim() : "";
      const menu = typeof item.menu === "string" ? item.menu.trim() : "";
      const count = Array.isArray(item.links) ? item.links.length : 0;
      if (menu) return `${title || "Menu"} · from menu`;
      return `${title || "Untitled"} · ${count} link${count === 1 ? "" : "s"}`;
    }
    case "contact":
      return typeof item.title === "string" && item.title.trim()
        ? item.title.trim()
        : "Phone, email, address";
    case "copyright":
      return typeof item.text === "string" && item.text.trim()
        ? item.text.trim().slice(0, 40)
        : "Year and store name";
    case "payments": {
      const logos = Array.isArray(item.logos) ? item.logos.length : 0;
      if (logos > 0) return `${logos} logo${logos === 1 ? "" : "s"}`;
      return typeof item.imageUrl === "string" && item.imageUrl.trim()
        ? "Artwork set"
        : "No artwork yet";
    }
    case "image":
      return typeof item.imageUrl === "string" && item.imageUrl.trim()
        ? typeof item.url === "string" && item.url.trim()
          ? "Linked picture"
          : "Picture"
        : "No picture yet";
    case "newsletter":
      return typeof item.title === "string" && item.title.trim()
        ? item.title.trim().slice(0, 40)
        : "Email signup";
    case "addresses": {
      const count = Array.isArray(item.addresses) ? item.addresses.length : 0;
      return `${count} address${count === 1 ? "" : "es"}`;
    }
    case "language":
      return "Language picker";
    case "currency":
      return "Store currency";
    case "backToTop":
      return typeof item.label === "string" && item.label.trim()
        ? item.label.trim()
        : "Back to Top";
    case "brand":
      return "Store logo";
    case "social":
      return "Icons from Branding";
  }
  return "";
}
