# Extraaaz on Storify — user acceptance tests

Run these on the production-like environment against `plan.html` §12. Each row needs a
pass/fail mark, the tester's initials and the date. The release is accepted when every
row passes and no critical or high defect is open.

Portal: `/network` (all tiers). Owner admin: `/admin/network`. Money is shown in rupees,
stored in paise, GST inclusive.

## 0. Before the session

| Item | Where | Done |
| --- | --- | --- |
| Environment variables from the "Extraaaz seller network" block of `.env.example` are set, with `NEXT_PUBLIC_APP_URL` on HTTPS | host | |
| `CRON_SECRET` set and `/api/cron/extraaaz-network` scheduled every 5 minutes (store events, tracking sync) | host scheduler | |
| Shiprocket enabled in Admin → Settings → Shipping with a pickup location; `DELHIVERY_API_TOKEN` and `DELHIVERY_PICKUP_LOCATION` set | admin, host | |
| Wildcard DNS `*.<EXTRAAAZ_SUBDOMAIN_BASE>` and the wildcard certificate exist | DNS | |
| A WooCommerce test store with the `extraaaz-woo` plugin installed | Leebykart | |
| A Shopify development store, the Partner app created, `shopify.app.toml` filled in and deployed | Leebykart | |
| AI enabled in Admin → Settings → AI (optional: every AI screen still works by hand without it) | admin | |
| `pnpm exec vitest run tests/extraaaz` passes (isolation, waterfall to the paisa, logistics, AI rules, reports) | CI | |

## 1. A seller's journey on WooCommerce (phases 1, 2, 4, 5)

| # | Step | Expected | Pass |
| --- | --- | --- | --- |
| 1.1 | Owner creates a franchise, the franchise invites a distributor; both submit KYC; owner approves | Each organisation is `active`; the KYC tab disappears for them | |
| 1.2 | A test seller and a test supplier sign up as Storify vendors; the distributor attaches them (Sellers & suppliers) | Both show under the distributor; the seller sees only its own data | |
| 1.3 | Seller submits KYC with bank details; distributor approves | Seller KYC `approved`; withdrawals become possible | |
| 1.4 | Supplier offers a product (Catalogue → Offer) with base price, GST and stock | It appears in the seller's catalogue with its floor | |
| 1.5 | Seller opens Brand Builder: saves name and logo, picks the product at the suggested price, publishes | Listing `published` on the storefront; the profit line shows what the seller keeps | |
| 1.6 | Seller connects WooCommerce (Store connections), pushes the listing | Product appears in Woo with network SKU; health shows the last sync | |
| 1.7 | Place a COD order in Woo for the product | Within a cron cycle a network order appears in Orders, allocated to the supplier's warehouse; the seller gets an email | |
| 1.8 | Supplier or seller opens the order → Route and ship: compares Shiprocket and Delhivery, books the picked courier | AWB, label and tracking URL shown; tracking written back to Woo | |
| 1.9 | Download the packing slip and tax invoice | Both carry the branch's brand; invoice numbers use `EXTRAAAZ_INVOICE_PREFIX` | |
| 1.10 | Courier marks delivered (or wait for sync) | Order `delivered`; Wallets: supplier, seller, distributor, franchise and platform each credited, held until the settlement window | |
| 1.11 | Owner records the COD remittance for the AWB (COD remittance tab) | Ageing row clears; re-uploading the same reference is refused | |
| 1.12 | After the hold, the seller requests a withdrawal; the owner approves and marks it paid | Withdrawal `paid`; the statement (CSV/PDF) shows the debit | |

## 2. The same journey on a Shopify development store (phases 4, 5)

| # | Step | Expected | Pass |
| --- | --- | --- | --- |
| 2.1 | Seller enters the dev store domain (Store connections → Shopify) and approves the install | Connection `active`; per-shop webhooks registered | |
| 2.2 | Repeat 1.6–1.10 with a prepaid order | Same outcome; an unpaid order is not taken until it is paid | |
| 2.3 | Trigger `customers/redact` and `shop/redact` from the Partner Dashboard | Customer name, phone, email and street are erased on those orders; amounts and pincode stay | |
| 2.4 | Trigger `customers/data_request` | The support address receives the request email | |
| 2.5 | Uninstall the app | Connection removed; the seller sees it disconnected | |

## 3. Branding (phases 1, 6) — WL-1 to WL-8

| # | Step | Expected | Pass |
| --- | --- | --- | --- |
| 3.1 | Owner sets brand policy (Brand tab, platform root): lock "powered by", allow custom colours | Locked fields cannot be changed by branches | |
| 3.2 | Franchise sets name, logo, colours, support email, help page and subdomain | Preview matches; save publishes without a deploy | |
| 3.3 | "Check domain" on the subdomain | DNS resolves and the certificate status reads *issued* (WL-2) | |
| 3.4 | Open `https://<slug>.<base>/network` signed in as the franchise's seller | Portal header, colours and footer are the franchise's | |
| 3.5 | Repeat 3.2–3.4 for the distributor | The distributor's own brand shows to its sellers | |

## 4. Money to the paisa (phase 2, repeated in phase 5)

Use the agreed order set: one prepaid, one COD, one RTO, one partial refund.

| # | Step | Expected | Pass |
| --- | --- | --- | --- |
| 4.1 | Export each tier's statement for the period | Every order's shares add up to its total to the paisa; GST lines match the invoice | |
| 4.2 | RTO: mark the parcel returned, then Receive return on the order | Stock restocked; the sale is reversed; both shipping legs are charged to the seller | |
| 4.3 | Refund part of the prepaid order in the store | Only the refunded share is reversed | |
| 4.4 | Reports → Dashboard for the period | GMV, commission and seller margin match the statements | |

## 5. Logistics exceptions (phase 5) — FR-20 to FR-29

| # | Step | Expected | Pass |
| --- | --- | --- | --- |
| 5.1 | Order a quantity the warehouse does not have | Order held in exception with "Allocation is short"; owner clears it after restock | |
| 5.2 | A failed delivery (NDR) arrives | Order in NDR & RTO queue; seller emailed; Re-attempt calls Delhivery; Escalate emails the parent branch | |
| 5.3 | A high-risk COD order (repeat RTO phone or pincode) | RTO score and reasons on the order; Explain the risk gives advice; the router prefers the better delivery rate | |
| 5.4 | Open a weight dispute on a shipment | Dispute moves open → investigating → resolved with notes | |
| 5.5 | Reports → NDR & RTO by courier and pincode; COD ageing | Both export to CSV and Excel | |

## 6. Manufacturing (phase 7) — FR-33 to FR-38

| # | Step | Expected | Pass |
| --- | --- | --- | --- |
| 6.1 | Seller raises an RFQ (AI can draft the spec) and sends it to suppliers | Suppliers emailed; it does not appear among shopper quotes | |
| 6.2 | Two suppliers quote; seller compares and requests a sample | Sample charge per policy; rejected sample charged as agreed | |
| 6.3 | Approve the sample, issue the purchase order, pay the advance from the wallet | PO number issued; advance held | |
| 6.4 | Supplier completes milestones; QC checklist passes | Each step on the RFQ timeline | |
| 6.5 | Dispatch with "Book with courier" | AWB from the network courier recorded on the RFQ | |

## 7. AI, help and tickets (phase 8) — FR-39 to FR-44, AI-1 to AI-6

| # | Step | Expected | Pass |
| --- | --- | --- | --- |
| 7.1 | Seller uses Profit / suggested price on a listing | Numbers come from the waterfall; "Why?" explains them; nothing saves until the seller publishes | |
| 7.2 | Seller drafts listing copy (Assistant tab) | Editable title and description | |
| 7.3 | Owner ranks suppliers on a sourcing request | Ranked candidates with reasons; the owner still picks | |
| 7.4 | Seller asks the assistant about an order | Answer uses only the seller's orders and the help page | |
| 7.5 | Spend an organisation's monthly AI cap | Screens say the allowance is used and keep working by hand; Reports → AI usage shows the refusals | |
| 7.6 | Seller opens a ticket; distributor escalates; franchise escalates | It moves one hop at a time, each holder is emailed, the route is logged; internal notes are hidden from the seller | |
| 7.7 | Confirm no AI screen changed a wallet, plan or withdrawal | Audit log shows no money events from AI | |

## 8. Isolation and audit (phase 1, 9) — WL-9, FR-2

| # | Step | Expected | Pass |
| --- | --- | --- | --- |
| 8.1 | As franchise A, open an order, wallet or ticket id of franchise B by URL | Not found | |
| 8.2 | As a seller, request another seller's statement | Refused | |
| 8.3 | Owner: Reports → Audit log for the session | Price, commission, permission, payout and KYC decisions are all listed; exports to CSV and Excel | |

## 9. Reports (phase 9, plan §9)

| Report | Who sees it | Checked |
| --- | --- | --- |
| Dashboard: orders, GMV, margin, active sellers, RTO rate | Every tier, its own tree | |
| Commission and settlement statements (Wallets → Statement) | Every tier, own rows | |
| NDR and RTO by courier and pincode | Owner, branches, sellers | |
| COD remittance ageing | Owner and finance | |
| Supplier performance: allocation-to-AWB days, cancellations, RTO | Owner (a supplier sees its own row) | |
| Franchise and distributor performance | Owner; a franchise for its distributors | |
| AI usage and cost | Owner | |
| Audit log | Owner | |

Every report filters by date, branch, category and courier where those apply, and
downloads as CSV and Excel.

## 10. Still with Leebykart

- Shopify listing copy, screenshots and the final privacy policy text (the page at
  `/network/privacy` states what the app does; replace with the legal copy).
- The signer for UAT, and production courier accounts for FR-21's live demonstration.
- SMS and WhatsApp accounts if those channels are needed at launch (email works on SMTP).

## Sign-off

| Role | Name | Signature | Date |
| --- | --- | --- | --- |
| Leebykart UAT owner | | | |
| Delivery lead | | | |
