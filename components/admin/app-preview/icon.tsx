import {
  BadgePercent,
  Check,
  ChevronDown,
  CircleCheck,
  Copy,
  createLucideIcon,
  Heart,
  House,
  LayoutGrid,
  List,
  MessageSquare,
  Package,
  Search,
  ShieldCheck,
  ShoppingCart,
  Star,
  Truck,
  Undo2,
  User,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

// The app's `cart-plus` is Lucide's cart with a plus drawn inside it; Lucide has no such icon.
const CartPlus = createLucideIcon("app-cart-plus", [
  ["circle", { cx: "8", cy: "21", r: "1", key: "a" }],
  ["circle", { cx: "19", cy: "21", r: "1", key: "b" }],
  [
    "path",
    {
      d: "M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12",
      key: "c",
    },
  ],
  ["path", { d: "M13.5 8.5v5", key: "d" }],
  ["path", { d: "M11 11h5", key: "e" }],
]);

/** The app's icon names (src/components/ui/icon.tsx) the home screen draws, as the same Lucide shapes. */
const ICONS = {
  home: House,
  search: Search,
  grid: LayoutGrid,
  list: List,
  cart: ShoppingCart,
  "cart-plus": CartPlus,
  heart: Heart,
  user: User,
  star: Star,
  copy: Copy,
  check: Check,
  "check-circle": CircleCheck,
  "chevron-down": ChevronDown,
  truck: Truck,
  shield: ShieldCheck,
  return: Undo2,
  chat: MessageSquare,
  wallet: Wallet,
  percent: BadgePercent,
  package: Package,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

/** Closed outlines, which `filled` turns solid; any other icon ignores it. */
const FILLABLE = new Set<IconName>(["home", "heart", "star", "user"]);

interface AppIconProps {
  name: IconName;
  size?: number;
  /** The colour, as a `text-(--ap-…)` class; `foreground` by default. */
  className?: string;
  filled?: boolean;
  strokeWidth?: number;
}

export function AppIcon({ name, size = 24, className, filled = false, strokeWidth = 2 }: AppIconProps) {
  const Shape = ICONS[name];
  return (
    <Shape
      size={size}
      strokeWidth={strokeWidth}
      fill={filled && FILLABLE.has(name) ? "currentColor" : "none"}
      className={cn("shrink-0 text-(--ap-foreground)", className)}
    />
  );
}
