# Seller app UX blueprint

The seller app is where a reseller picks Lee by Kart products, sets a price, shares them and gets paid. It lives at `/seller`, is mobile-first (an installable web app with bottom navigation) and scales up to a sidebar layout on desktop.

Every screen answers one of two questions: **"what should I do now?"** or **"how much will I earn?"**

## Screen map

| Tab | Route | Purpose |
|---|---|---|
| Today | `/seller` | Earnings at a glance, things that need attention, products worth selling |
| Discover | `/seller/catalogue` | Browse Lee by Kart's catalogue like a shopping app; every card shows what the seller earns |
| My products | `/seller/products` | What the seller is selling: live, paused, price; reprice, pause, share |
| Orders | `/seller/orders` | Each order as a live timeline: received, packed, shipped, delivered, with what the seller earns |
| Wallet | `/seller/wallet` | Available balance, money on the way, withdrawals, statement |

Overlays used across tabs:
- **Sell sheet**: product details, the profit slider, the cost breakdown, and one-tap publish.
- **Share sheet**: WhatsApp, copy link and the phone's own share menu, with the seller's price in the message.

## Hero journeys

1. **First sale in 10 minutes.** Today shows "List your first product" → Discover → tap a card → the profit slider starts at the suggested price → "Start selling" → celebration → share on WhatsApp → an order arrives → it appears on Today and in Orders.
2. **A cost went up.** Lee by Kart raises a base price, the listing is paused automatically, and Today shows "2 products paused: cost went up". Tapping the card opens the sell sheet at the new floor; slide and publish again.
3. **Get paid.** The Wallet shows available versus on-the-way money. "Withdraw" asks for an amount (prefilled with everything available) and confirms. The statement shows each sale and payout.

## Visual language

The base is **clean and premium**: warm off-white paper, near-black ink, generous spacing, large numbers, rounded 20px cards and soft shadows. **Vibrant moments** are saved for products and money: the "Earn ₹X" badge, the profit number, the celebration after publishing, and the wallet balance.

Three accent directions share the same base, switched by `data-kart-theme` on the app shell (`components/kart/kart-root.tsx`):

| Direction | Accent | Feel |
|---|---|---|
| `saffron` (default) | Saffron orange `#F2610D` | Warm, Indian, energetic |
| `indigo` | Electric indigo `#4F46E5` | Fintech, premium, calm |
| `rani` | Rani pink `#D61F69` | Fashion-forward, bold |

Money always uses the same **profit green** (`#0E9F6E`), so "earn" reads the same in every direction.

## Tokens

Defined in `app/kart-tokens.css` and exposed as Tailwind colours (`bg-kart-accent`, `text-kart-ink`, ...):

- `--kart-paper`, `--kart-surface`, `--kart-ink`, `--kart-ink-soft`, `--kart-line`: neutrals
- `--kart-accent`, `--kart-accent-soft`, `--kart-on-accent`: the direction's accent
- `--kart-money`, `--kart-money-soft`: profit and earnings
- `--kart-warn`, `--kart-warn-soft`, `--kart-danger`, `--kart-danger-soft`: attention states

Type: Inter with tight tracking for headings; tabular numerals for all money. Motion: spring transitions on sheets and numbers, 150–250 ms fades, and no motion when the user asks for reduced motion.

## Components (`components/kart`)

- `KartRoot`: theme scope.
- `Money` and `AnimatedNumber`: rupee formatting and counting animation.
- `ProductCard`: image, earn badge and price.
- `ProfitSlider`: price between floor and MRP with live profit.
- `ActionCard`: a tappable task.
- `WalletCard`: the balance hero.
- `BottomSheet`: a bottom drawer on phones and a side panel on desktop.
- `ShareSheet`: WhatsApp, copy link and native share.
- `OrderTimeline`: order progress steps.
- `EmptyState`, `Chip`, `Skeletons`: supporting pieces.

## Next iterations

- AI command bar ("list all kurtis under ₹500 at 35% margin").
- AI-generated share creatives.
- Hindi strings.
- Per-variant pricing.
- Bulk listing with markup rules.
- The Lee by Kart "Offer to sellers" studio.
