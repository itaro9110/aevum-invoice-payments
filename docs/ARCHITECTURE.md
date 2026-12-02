# Architecture — Invoice Payments on Aevum

## What it is

A merchant creates an invoice on chain, a buyer pays it in tUSD8, and the `Paid` event is the receipt. The invoice only counts as settled when the payment matches its amount exactly — that rule is the whole product: it closes the starter kit's known dust-payment hole (`pay(orderId, 1)` marking any order "paid" for 0.000001 tUSD8).

## Diagram

```
  Merchant (browser wallet)                Buyer (browser wallet)
         │                                        │
         │  createInvoice(id, amount, due, memo)  │
         ▼                                        │
  ┌──────────────────┐                            │
  │ InvoiceRegistry  │  status derived on read:   │
  │  - invoice terms │  Unpaid / Paid / Cancelled │
  │  - cancel        │  / Expired                 │
  └────────┬─────────┘                            │
           │ reads paymentOf(id)                  │
           ▼                                      │
  ┌──────────────────┐     pay(id, amount)        │
  │ Checkout         │ ◄──────────────────────────┤
  │  - pay           │     or payWithAuthorization│
  │  - Paid event    │     (EIP-3009 + relayer)   │
  └────────┬─────────┘                            │
           │ transferFrom → merchant              │
           ▼                                      │
  ┌──────────────────┐                            │
  │ tUSD8 (6 dec)    │  merchant receives amount  │
  └──────────────────┘                            │
           │
  Web app reads both contracts to show status + receipt.
  Relayer (/api/relay) reads the invoice amount from the
  registry before submitting a gasless payment.
```

Two sources of truth, never duplicated: the registry owns the invoice (terms, cancellation, expiry); Checkout owns the money (who paid, how much, when). Status is derived on read from those two plus the clock.

## Core workflows

### Create an invoice

1. Merchant opens `/invoices`, connects a wallet, enters an amount (tUSD8), an optional memo (≤200 bytes) and an optional due date.
2. The browser generates a random 32-byte invoice id (`crypto.getRandomValues` → `keccak256`). Random on purpose: a predictable id could be claimed in advance with a dust payment.
3. One transaction: `InvoiceRegistry.createInvoice(id, amount, dueAt, memo)`. The `InvoiceCreated` event is the record; the invoice list reads those events back.
4. The merchant shares the invoice link (`/invoices/<id>`) with the buyer.

### Pay an invoice

1. Buyer opens the invoice link. The page reads `InvoiceRegistry.getInvoice(id)` — terms, status, merchant — and `Checkout.paymentOf(id)`.
2. If Unpaid, the buyer picks a mode:
   - **Standard:** approve exactly the invoice amount to Checkout, then `Checkout.pay(id, amount)`. Two transactions, buyer pays gas in tQDAY.
   - **Gasless:** the buyer signs an EIP-3009 `ReceiveWithAuthorization` (nonce = `Checkout.authorizationNonce(id)`, valid 10 minutes, exact amount, only this invoice). The relayer (`/api/relay`) verifies the amount against the registry, simulates, then submits `payWithAuthorization`. The buyer needs no tQDAY.
3. The page waits for the receipt, then shows the `Paid` event as the receipt with an explorer link.

### Verify a receipt

`/receipts/<orderId>` reads `Checkout.paymentOf(orderId)` and checks the amount against the registry invoice (or the demo order's price for non-invoices). A payment with the wrong amount shows "Wrong amount" and is not treated as settled. The page trusts nothing but the chain.

### Cancel an invoice

The merchant can cancel an Unpaid invoice (`cancelInvoice`). A settled invoice can never be cancelled. A wrong-amount (dust) payment does not settle, so the merchant cancels and re-issues a fresh invoice — the buyer can never pay the cancelled id again (`AlreadyPaid` in Checkout).

## Contracts

| Contract | Address (Aevum testnet 44005) | Source |
| --- | --- | --- |
| InvoiceRegistry | [`0x3BF4E9e4bf6f1d4b6D0Ec79E6Bc17c50da080C10`](https://explorer-test.qday.info/address/0x3BF4E9e4bf6f1d4b6D0Ec79E6Bc17c50da080C10) (deploy tx [`0xc8dce9ef5647403fe1a3c1999b39220a8230428945dc63fd0211add84a510e30`](https://explorer-test.qday.info/tx/0xc8dce9ef5647403fe1a3c1999b39220a8230428945dc63fd0211add84a510e30), block 4645688) | `contracts/src/InvoiceRegistry.sol` |
| Checkout | [`0xA79F2cCB4470f5E499eA60a08888b49636AA6228`](https://explorer-test.qday.info/address/0xA79F2cCB4470f5E499eA60a08888b49636AA6228) (deploy tx [`0x6fd1beb53b2f3bb23ada5d783a9835e904d66a42c4b108b55f49145b9aa61b66`](https://explorer-test.qday.info/tx/0x6fd1beb53b2f3bb23ada5d783a9835e904d66a42c4b108b55f49145b9aa61b66), block 4645688) | `contracts/src/Checkout.sol` (kit) |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` | QDay |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` | QDay |

Deployed from commit: [`2b2fb06`](https://github.com/itaro9110/aevum-invoice-payments/commit/2b2fb06ae14a04948b6e157b784c4aa4cc48e1ac) (sources identical to local `1ace18f`).

Live demo on testnet (2 Dec 2026): invoice `0xbe6a8d07ca305ff931eb7518a95bf6604cf4d876d1a6b5235f4b8fe1dc1ec61f` (1 tUSD8) — created in tx [`0x4c3693c9…`](https://explorer-test.qday.info/tx/0x4c3693c90b32271d74f2891a6625af08927c504a98abe2e8d63effdaae34ed40) (block 4645788), paid exactly in tx [`0x2389050e…`](https://explorer-test.qday.info/tx/0x2389050e2c91c278561af79ce83cc1935b99ad8571e9213151194480366fdcda) (block 4645806); `statusOf` = Paid, `paymentOf` = payer main-burner, amount 1,000,000, paidAt 1796174512.

## Verification (local + fork)

- Unit tests: `make test` — 31/31 pass (11 Checkout + 20 InvoiceRegistry), run locally with no network.
- Fork tests: `make test-fork` — 7/7 pass against the real tUSD8 on a local fork of Aevum (3 kit `AevumFork` + 4 `InvoiceRegistryFork`: exact pay settles, dust pay doesn't settle and can be cancelled, expiry, gasless pay settles).
- Build: `make build` — forge build + Shanghai opcode check, 6 bytecode blobs Shanghai-safe.
- Web: `pnpm --filter web typecheck` and `pnpm --filter web build` (Next.js 16, React 19, wagmi 2 + RainbowKit).

## Demos

### Anvil demo (empty local chain, MockUSD8)

Run 2 Dec 2026, script `scripts/anvil-demo.sh` (anvil 127.0.0.1:8545, chain 31337).
Full transcript: `docs/anvil-demo-transcript.log`.

- Deploy (via `make deploy-local`): MockUSD8 `0x...` (deployer minted 1,000 at deploy),
  Checkout + InvoiceRegistry deployed by the extended `Deploy.s.sol`.
- Mint 100 MockUSD8 to buyer anvil account 1 `0x70997970C51812dc3A010C7d01b50e0d17dc79C8`.
- Invoice 1: `0x35b1fd2f0b70e2a088687be59c6fe6172a2e4c36470303fc2d8efeaa17188525`,
  25 tUSD8, merchant anvil account 0 `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`.
  - create tx `0xd42e088afee2c06764dcc51bdbdaa11af37fe98a3864886fe923769a7f6878ac`
  - approve tx `0xb32c9aca07437ac4524a2341b355f7e20fae380512459fc669b308149aec22a0`
  - pay tx `0x83322a20b0c0e45cc436d5eab4622a8435935d53e84cffaef87a8a8d691ea8a0`
  - `statusOf` → **1 (Paid)**; `paymentOf` → payer `0x7099…79C8`, amount 25,000,000;
    merchant balance 1,025,000,000 (= 1,000 deploy mint + 25 paid). ✓
- Dust case: invoice 2 `0x4cf072afaa49dd1c536ec5d724137e5412d2e2b4cffebddc32c1d51ed5e55a78`,
  10 tUSD8, paid 1 base unit (tx `0x5dcee76d7e96a3f9841c9c75f1db575cfe310822b6252851a180354445145bbe`).
  `statusOf` stays **0 (Unpaid)** even though Checkout recorded the dust — the hole is closed.
  Merchant cancels (tx `0x2135f81d30646f954f7ea05d4b32b877eb49cc4370dd895da3fe3b40f685d6a9`),
  `statusOf` → **2 (Cancelled)**. ✓
- 7 transactions, all `status 1 (success)`; script exits 0 (all asserts pass).

### Fork demo (local copy of Aevum, real tUSD8)

Run 2 Dec 2026, script `scripts/fork-demo.sh` (`make fork` on 127.0.0.1:8555, chain 440050).
Full transcript: `docs/fork-demo-transcript.log`.

- Deploy (via `make deploy-fork`, throwaway deployer `0x631ebDBd814856B8C4A8BdfFB8980B9Ca227C8a4`):
  token = real tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483` (asserted),
  Checkout `0x3c721766590C10c26e315d006E4950ea54E10684`,
  Registry `0x653c2129Aa98aC777BBe5e04F04a0cbbe3867C64`.
- Deal: buyer `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` got 100 tUSD8 + 10 tQDAY
  (balance after deal 9,126,000,000 — the forked account already held 9,026 tUSD8 on testnet).
- Invoice 1: `0xfa11ad925f116ef708bcce0a8dfa84b0e9d735f187b4d3e419b52c6bcf344831`,
  25 tUSD8, merchant anvil account 0.
  - create tx `0xc2b9b172394533bcec12368316e2351a9026a6b5a7652782dfbd22e5afbfd352`
  - approve tx `0x3575f631b34fbdc4f023b039e570bed703eb2b20914df2b69ca1e2ae7d183e10`
  - pay tx `0xf3b1618338f36b04bde9ef941e607d4f7a7bdcf7202ec212d8cddab6867e29a8`
  - `statusOf` → **1 (Paid)**; `paymentOf` → payer `0x7099…79C8`, paidAt 1796174287,
    amount 25,000,000; merchant balance 0 → 25,000,000 (delta exactly 25,000,000). ✓
- Dust case: invoice 2 `0x64fbbaf9812edea3142e699b6e6a7f37d629a634fb9eeef8c96faacff81acd69`,
  10 tUSD8, paid 1 base unit (tx `0x351d6b870cbad285e690968b7e98c685a67c730ff1955ce8ca9eeb5145c7e768`).
  `statusOf` stays **0 (Unpaid)** — the hole is closed against the real tUSD8 too.
  Merchant cancels (tx `0x9d9992c1a5f53ee0531e6f220f649a6d58652f2069ba0fa7df0434d780f56052`),
  `statusOf` → **2 (Cancelled)**. ✓
- 7 transactions, all `status 1 (success)`; script exits 0 (all asserts pass).
- Note: the fork takes ~40–50s to answer its first RPC call (state fetch through the proxy);
  `make fork` must be started before the demo, and `make test-fork` likewise.

## Assumptions

- One merchant per deployment: `Checkout.merchant` is fixed at deploy time. Multi-merchant invoicing would need one Checkout per merchant (or a merchant field per invoice + a router) — out of scope for this challenge.
- The invoice amount is fixed at creation. No partial payments, no edits: a wrong invoice is cancelled and re-issued.
- The relayer's rate limits and daily cap live in process memory. Fine for `next start` on one server; on serverless (Vercel) each instance has its own copy — move them to a shared store (Redis) before relying on them.
- The web app's invoice list scans the last 5,000 blocks of `InvoiceCreated` events (or from the deploy block when set). Old invoices on a long-lived deployment need the deploy block set or a wider window.
- Due dates are wall-clock (`block.timestamp`). An invoice becomes Expired only after its due date passes while still unpaid; a payment before the due date keeps it Paid forever.
- Memo is free text, at most 200 bytes, stored on chain. Don't put secrets or personal data in it.

## Limitations

- No partial payments, no refunds, no invoice edits, no multi-currency (tUSD8 only).
- No dispute flow: once paid, the money is with the merchant. Disputes are out of scope.
- The merchant address in Checkout is fixed at deploy time; changing it means redeploying.
- Explorer contract verification doesn't work on Aevum testnet yet — addresses + exact commit are the proof.
- The demo checkout page (`/checkout`) still uses the kit's fixed demo order (1.05 tUSD8); the invoice pages are the real product.

## Roadmap

- Multi-merchant: one Checkout per merchant, or a registry-owned merchant per invoice.
- Partial payments and overpayment handling (refund the excess).
- Invoice templates and recurring invoices (monthly billing).
- Confirmation of Payee: name-to-address mapping so the buyer sees who they're paying before signing.
- Relayer limits in a shared store (Redis) for serverless hosting.
- Email / webhook notification when an invoice is paid.
