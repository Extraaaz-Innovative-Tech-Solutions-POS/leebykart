# Lee by Kart seller network — Scope and what is included

**Base:** Storify 3.2.0 (Next.js App Router)  
**Currency:** INR (paise in the ledger; rupees on screen)  
**Companion docs:** `plan.html` (delivery plan), `docs/extraaaz/UAT.md` (acceptance script)

This is the seller–supplier network for Leebykart: platform → franchise → distributor → seller / supplier, with WooCommerce and Shopify connected stores, Indian couriers, GST-aware settlements, branding, manufacturing RFQs, AI assistance, and tree-scoped reports.

---

## Status

| Area | Status |
| --- | --- |
| Software build (phases 0–9) | **Complete** |
| Automated tests (`pnpm exec vitest run tests/extraaaz`) | **84 passing** |
| Type-check (`tsc --noEmit`) | **Clean** |
| Live UAT / Leebykart sign-off (`plan.html` §12) | **Pending** — run `docs/extraaaz/UAT.md` |
| Shopify Partner deploy + listing copy | **Blocked on Leebykart** (toml placeholders remain) |

---

## How to access locally

| URL | Who |
| --- | --- |
| http://localhost:3000 | Storefront |
| http://localhost:3000/en/network | Partner portal (franchise / distributor / seller / supplier) |
| http://localhost:3000/en/admin/network | Platform network console |
| http://localhost:3000/en/network/privacy | App privacy page (Shopify / Woo listing link) |

**Default admin (local):** `admin@leebykart.com` / `Leebykart@123`

Start the app from `Storify-main-app`:

```powershell
pnpm exec next dev
```

Cron (store events + tracking), when needed:

```text
GET /api/cron/extraaaz-network
Authorization: Bearer <CRON_SECRET>
```

---

## What is included (by phase)

### Phase 0 — Policy defaults
- Locked network rules in `lib/extraaaz/policy.ts` (waterfall, settlement holds, GST, couriers primary Shiprocket / secondary Delhivery, subdomain base, AI monthly cap, RFQ charges).

### Phase 1 — Organisation tree
- Platform, franchise, distributor organisations with parent path.
- Invite, KYC submit / approve, suspend.
- Sellers and suppliers attached under a branch.
- Scoped permissions and cross-tenant isolation (a franchise cannot open another franchise’s data).
- Partner portal at `/network` and admin at `/admin/network`.

### Phase 2 — Money
- Commission plans (platform / franchise / distributor basis points).
- Paise waterfall on every sale; wallets with hold until settlement window.
- GST-aware tax invoices and commission GST.
- Withdrawals: request → approve → pay / reject.
- Statements as JSON, CSV, Excel, PDF.
- Reversal on refund and RTO.

### Phase 3 — Catalogue
- Supplier-owned stock and network catalogue offers (base price, GST, floor, ceiling, visibility).
- Seller listings with price floors; storefront publish / pause.
- Unlisted / sourcing request queue.
- Supplier API key for stock updates.

### Phase 4 — Connected stores
- WooCommerce plugin (`extraaaz-woo`) + REST adapter: push listings, signed webhooks, stock, price, tracking, health.
- Shopify public (unlisted) app in the same Next app: OAuth, webhooks, same sync behaviour.
- Compliance handlers: `customers/data_request`, `customers/redact`, `shop/redact`, uninstall.
- `shopify.app.toml` + `/network/privacy` for review packaging.

### Phase 5 — Logistics
- Warehouse allocation (nearest stock; exception when short).
- Delhivery carrier adapter (token via env; Shiprocket via existing settings).
- Quote / route / ship with RTO-aware courier pick.
- NDR queue (reattempt, escalate); RTO receive → restock + ledger reverse.
- COD remittance ageing and idempotent remittance recording.
- Disputes (weight, COD short, damage, etc.).
- Packing slip and tax invoice PDFs.

### Phase 6 — Brand / white-label
- Organisation brand: name, logo, colours, support contacts, help page, subdomain / custom domain.
- Owner policy flags (what branches may change).
- Domain check with DNS + wildcard certificate status.
- Brand applied to portal, invoices, packing slips, statements.

### Phase 7 — Manufacturing
- RFQ through quote, sample, purchase order, milestones, QC, dispatch.
- Separate from shopper quotes.
- AI draft helpers on the RFQ; “Book with courier” for dispatch.

### Phase 8 — AI and support
- Price / profit calculator and suggestion on listings (numbers from waterfall; AI only explains).
- RTO advice on the order.
- Sourcing supplier ranking (platform).
- Seller assistant (help from tenant help page + own orders).
- Listing copy draft.
- Per-organisation monthly AI call meter; no AI path posts the ledger.
- Tickets that move one hop up the tree; emails; internal notes hidden from vendors.
- Seller Brand Builder (name/logo → pick products at suggested prices → publish → connect store).

### Phase 9 — Reports and handover
- Tree-scoped reports: dashboard, supplier performance, franchise / distributor performance, AI usage, audit.
- Filters: date, branch, category, courier; CSV and Excel export.
- Commission / NDR / COD ageing already exportable from their own tabs.
- UAT script: `docs/extraaaz/UAT.md`.
- Network env vars documented in `.env.example`.

---

## Portal tabs (what you see after login)

| Tab | Typical audience |
| --- | --- |
| KYC | Branch / vendor until approved |
| Organisations | Platform, franchise |
| Sellers & suppliers | Managers |
| Commission | Platform, franchise |
| Brand Builder | Sellers |
| Catalogue / Sourcing requests | All network roles |
| Store connections | Non-supplier vendors and managers |
| Brand | Managers |
| Orders / NDR & RTO / Disputes | Sellers and above (as scoped) |
| COD remittance | Managers |
| Wallets / Withdrawals | All (own or tree) |
| Manufacturing | All |
| Reports | Tree-scoped; owner-only reports gated |
| Tickets / Assistant | All |

---

## Requirement coverage (Must)

Traceability IDs from `plan.html` §13 that the build targets:

- **Business:** BO-1 … BO-7  
- **White-label:** WL-1, WL-2, WL-4, WL-7, WL-9 (and Should WL-3, WL-5, WL-6, WL-8 where implemented)  
- **Commission / money:** CM-1 … CM-3, CM-5 … CM-8 (Should CM-4, CM-9 as designed)  
- **Functional:** FR-1 … FR-5, FR-7 … FR-24, FR-26 … FR-30, FR-32 … FR-41, and Should/Could FR-12, FR-19, FR-25, FR-31, FR-38, FR-39, FR-42 … FR-44 where built  
- **AI:** AI-1 … AI-3, AI-6 (Should AI-4; Could AI-5 as seller help)

**Not built (explicitly out of phase-9 Musts):**

- **FR-6** — seller transfer between branches with owner approval (*Could / if time remains*).

---

## What is not included (out of scope or client-owned)

| Item | Notes |
| --- | --- |
| Native mobile apps / extra marketplaces | Out of Extraaaz scope; Storify may already have unused pieces |
| Cross-border multi-currency | Out of scope for this release |
| Live UAT sign-off | Leebykart runs `UAT.md` on a production-like host |
| Production Shopify listing | Partner account, copy, screenshots, signer from Leebykart |
| Final legal privacy text | Page describes behaviour; legal copy from Leebykart |
| Live courier accounts | Shiprocket + Delhivery credentials from Leebykart (FR-21 demo) |
| Wildcard DNS / SSL for `*.EXTRAAAZ_SUBDOMAIN_BASE` | Hosting from Leebykart; set `EXTRAAAZ_WILDCARD_CERT=0` until issued |
| SMS / WhatsApp at launch | Optional; email works on SMTP alone |

---

## Key environment variables

See the “Extraaaz seller network” and Delhivery blocks in `.env.example`:

- `NETWORK_ENCRYPTION_KEY` — store tokens  
- `DELHIVERY_API_TOKEN`, `DELHIVERY_PICKUP_LOCATION`, `DELHIVERY_MODE`  
- `EXTRAAAZ_SUBDOMAIN_BASE`, `EXTRAAAZ_WILDCARD_CERT`  
- `EXTRAAAZ_GSTIN`, `EXTRAAAZ_GST_STATE_CODE`, `EXTRAAAZ_INVOICE_PREFIX`  
- `EXTRAAAZ_SUPPORT_EMAIL`  
- `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`  
- `CRON_SECRET` — cron for `/api/cron/extraaaz-network`

---

## Verification commands

```powershell
cd Storify-main-app
$env:VITE_CONFIG_NATIVE_IGNORE_WARNING="true"
pnpm exec vitest run tests/extraaaz
$env:NODE_OPTIONS="--max-old-space-size=6144"
pnpm exec tsc --noEmit -p tsconfig.json
```

---

## Acceptance (still required for “done” commercially)

From `plan.html` §12, each must be **demonstrated** to Leebykart:

1. Must requirements shown (WL-2 subdomain + cert status; FR-21 on live courier accounts).  
2. WooCommerce seller journey end-to-end with wallet updates.  
3. Same journey on a Shopify development store.  
4. Franchise + distributor onboarded with own branding.  
5. Waterfall matches to the paisa on COD, prepaid, RTO, refund.  
6. One RFQ through to dispatch.  
7. No critical or high defect open.

Use **`docs/extraaaz/UAT.md`** as the runbook and sign-off sheet.
