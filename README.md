# Invoice Payments on Aevum

Send an invoice, get paid in **tUSD8** on QDay Aevum testnet (chain `44005`), with an on-chain receipt. Built for the [Aevum Builder Challenge #1](https://qday.io/builder-challenge) (Invoice Payments track, DoraHacks `qday`, deadline 11 Dec 2026 16:00 HKT).

The problem it solves: a freelancer or small merchant wants to bill a client in stablecoin without a payment processor, a bank account, or trusting a screenshot. The invoice lives on chain, the payment settles on chain, and the receipt is an on-chain event anyone can verify.

How it works:

1. **Create** — the merchant creates an invoice (amount in tUSD8, optional due date, short memo). The invoice id is a random 32-byte value generated in the browser; it doubles as the Checkout `orderId`.
2. **Pay** — the buyer pays through `Checkout` (standard approve + pay, or gasless EIP-3009 signature + relayer). The money goes straight to the merchant.
3. **Receipt** — the `Paid` event is the receipt. The invoice only counts as settled when Checkout holds a payment for **exactly** the invoiced amount.

That last rule is the point. The starter kit's `Checkout` lets anyone pay any order id with any amount, so `pay(orderId, 1)` marks an order "paid" for 0.000001 tUSD8. `InvoiceRegistry` closes that hole: a dust payment leaves the invoice Unpaid, and the merchant can cancel it and re-issue a fresh one.

> **Judging counts activity on Aevum.** Contracts, payments and transfers must happen on Aevum testnet. Settling only on another chain (for example x402 on Base) doesn't count.

## Live deployment

| | |
| --- | --- |
| App | _TODO: Vercel URL once deployed_ |
| InvoiceRegistry (Aevum testnet, 44005) | [`0x3BF4E9e4bf6f1d4b6D0Ec79E6Bc17c50da080C10`](https://explorer-test.qday.info/address/0x3BF4E9e4bf6f1d4b6D0Ec79E6Bc17c50da080C10) |
| Checkout (Aevum testnet, 44005) | [`0xA79F2cCB4470f5E499eA60a08888b49636AA6228`](https://explorer-test.qday.info/address/0xA79F2cCB4470f5E499eA60a08888b49636AA6228) |
| tUSD8 | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |
| Deployed from commit | [`2b2fb06`](https://github.com/itaro9110/aevum-invoice-payments/commit/2b2fb06ae14a04948b6e157b784c4aa4cc48e1ac) (sources identical to local `1ace18f`) |

Example transactions (live on Aevum testnet, 2 Dec 2026 — demo invoice `0xbe6a8d07…ec61f`, 1 tUSD8, payer + merchant main-burner; see `docs/ARCHITECTURE.md` for the full transcript):

| | |
| --- | --- |
| Invoice created | [`0x4c3693c90b32271d74f2891a6625af08927c504a98abe2e8d63effdaae34ed40`](https://explorer-test.qday.info/tx/0x4c3693c90b32271d74f2891a6625af08927c504a98abe2e8d63effdaae34ed40) (block 4645788) |
| Invoice paid (exact amount) | [`0x2389050e2c91c278561af79ce83cc1935b99ad8571e9213151194480366fdcda`](https://explorer-test.qday.info/tx/0x2389050e2c91c278561af79ce83cc1935b99ad8571e9213151194480366fdcda) (block 4645806, status Paid verified on-chain) |

Contract verification on the Aevum explorer isn't available yet, so the addresses above and the exact deployment commit are the proof instead.

## Quickstart (5 minutes, no funds needed)

You need [Node 22+](https://nodejs.org), [pnpm](https://pnpm.io/installation) and [Foundry](https://book.getfoundry.sh/getting-started/installation) (`foundryup`).

```bash
git clone https://github.com/itaro9110/aevum-invoice-payments.git
cd aevum-invoice-payments
make install          # Solidity libs + JS packages
make build            # compile contracts + Shanghai opcode check
make test             # unit tests (local, no network)
make test-fork        # tests against the real tUSD8 on a local fork of Aevum
```

Run the whole app against a local copy of Aevum, with the real tUSD8 and free test balances:

```bash
# terminal 1: local copy of Aevum testnet on 127.0.0.1:8555 (chain 440050)
make fork

# terminal 2: deploy Checkout + InvoiceRegistry and give yourself test money
make deploy-fork                      # prints the Checkout and Registry addresses
make deal TO=<your wallet address>    # 100 tUSD8 + 10 tQDAY, on the fork only
cp web/.env.example web/.env.local
#   NEXT_PUBLIC_NETWORKS=fork,aevum
#   NEXT_PUBLIC_CHECKOUT_FORK=<address from deploy-fork>
#   NEXT_PUBLIC_REGISTRY_FORK=<address from deploy-fork>
make dev
```

No funds? Run it against an empty local chain instead: `make anvil` (terminal 1), then `make deploy-local` (deploys MockUSD8 + Checkout + InvoiceRegistry), `make mint TO=<address>` for test tokens, and `NEXT_PUBLIC_NETWORKS=local` with the `NEXT_PUBLIC_CHECKOUT_LOCAL` / `NEXT_PUBLIC_REGISTRY_LOCAL` addresses.

## Network details

| Network | QDay Aevum Testnet |
| --- | --- |
| Chain ID | `44005` |
| RPC | `https://rpc-test.qday.info` (HTTPS only, no WebSocket) |
| Explorer | [explorer-test.qday.info](https://explorer-test.qday.info) |
| Gas token | tQDAY (18 decimals), about 1 gwei. 1 tQDAY covers hundreds of contract calls. |
| EVM version | **Shanghai** |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` — 6 decimals, USDC-style: EIP-2612 `permit`, EIP-3009 signed transfers. EIP-712 domain `name: "tUSD8"`, `version: "2"`. |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` |

## Get test tokens

- **Discord faucet (for challenge participants, recommended):** join the [QDay Discord](https://discord.gg/bYPhjmrSfK), react with ✅ in `#verify`, then type `/faucet <your address>`. You get **1 tQDAY + 5 tUSD8**, once per Discord account and once per address.
- **Web faucet:** [faucet.qday.info](https://faucet.qday.info). It only pays addresses that hold a little ETH, USDT or USDC on Ethereum mainnet — if it says "address not eligible", use the Discord faucet.
- **Local fork:** `make deal TO=<address>` for unlimited test balances. Nothing leaves your machine.

1 tQDAY is plenty: deploying `Checkout` + `InvoiceRegistry` costs well under 0.01 tQDAY.

## Deploy to Aevum testnet

Keep your deployer key out of files and shell history. Foundry's encrypted keystore asks for the key once and a password each time:

```bash
cast wallet import aevum-deployer --interactive   # paste the key of a TEST wallet
cast wallet address --account aevum-deployer      # fund this address from the faucet
make deploy-aevum ACCOUNT=aevum-deployer          # deploys Checkout + InvoiceRegistry
```

Then set `NEXT_PUBLIC_CHECKOUT_AEVUM` and `NEXT_PUBLIC_REGISTRY_AEVUM` in `web/.env.local` and add `aevum` to `NEXT_PUBLIC_NETWORKS`. **Use a wallet made only for testing.** Never paste a private key into chat, an issue, or a committed file.

**Putting the app online:** set `NEXT_PUBLIC_NETWORKS=aevum` only. With `fork` or `local` listed, visitors get a "Local fork" option that points at their own 127.0.0.1. Give the relayer its own wallet with a little tQDAY (see `web/src/app/api/relay/route.ts` for its rails). Deploy the web app to Vercel from the repo root (`web` as Root Directory, `NEXT_PUBLIC_NETWORKS=aevum`, `NEXT_PUBLIC_CHECKOUT_AEVUM`, `NEXT_PUBLIC_REGISTRY_AEVUM`, `TRUSTED_IP_HEADER=x-vercel-forwarded-for`; add `RELAYER_PRIVATE_KEY` later in Project Settings to turn on gasless checkout).

## How it works

### Contracts

- **`contracts/src/Checkout.sol`** (from the starter kit) — takes one token and one merchant address. Each `orderId` can be paid once; the money goes straight to the merchant and a `Paid(orderId, payer, amount)` event is the receipt. Two ways to pay: `pay` (approve + pay, buyer pays gas) or `payWithAuthorization` (EIP-3009 signature, a relayer submits it, buyer needs no gas). The contract never decides the price.
- **`contracts/src/InvoiceRegistry.sol`** (ours) — the merchant creates an invoice: `createInvoice(invoiceId, amount, dueAt, memo)`. Status is derived on read, never stored twice: the registry is the source of truth for the invoice, Checkout is the source of truth for the money. An invoice is `Paid` only when Checkout holds a payment for its id with exactly its amount. `Unpaid` / `Paid` / `Cancelled` / `Expired` (past due date, unpaid). A settled invoice can never be cancelled; a wrong-amount payment doesn't settle, so it can be cancelled and re-issued. Memo at most 200 bytes.

### Web app

- **Invoices** (`/invoices`) — create an invoice (amount, memo, due date) and the merchant's invoice list, read from `InvoiceCreated` events. Cancel from the list.
- **Invoice** (`/invoices/[id]`) — terms, live status, pay (standard or gasless), receipt link. The amount paid is always read from the registry, never from the URL or the buyer's input.
- **Receipts** (`/receipts/[orderId]`) — reads `Checkout.paymentOf` and checks the amount against the registry invoice (or the demo order's price for non-invoices). Shows the `Paid` event transaction when the link carries one.
- **Activity** (`/activity`) — every `Paid` event from your Checkout, read in 1,000-block chunks (Aevum's `eth_getLogs` limit).
- **Setup** (`/`) — checks wallet, network, gas, tUSD8 balance, Checkout and InvoiceRegistry, and tells you exactly what to fix.
- **Relayer** (`/api/relay`) — submits gasless payments. Its rails: only your Checkout, only `payWithAuthorization`; only the invoice amount from the registry (or the demo price); not already paid, not already being submitted; simulated first; rate limits per IP and per payer, daily cap.

### The dust-payment hole, closed

| Attack | What happens |
| --- | --- |
| Buyer (or anyone) calls `pay(invoiceId, 1)` | Checkout records a 0.000001 tUSD8 payment; the invoice stays **Unpaid** because the amount doesn't match. |
| Buyer pays the wrong amount by mistake | Invoice stays **Unpaid**; the merchant cancels it and re-issues a fresh invoice (the buyer can't pay the old id again). |
| Buyer pays the exact amount | Invoice becomes **Paid**; the merchant receives the full amount. |

## Things that differ from Ethereum

| Topic | What happens | What to do |
| --- | --- | --- |
| **Shanghai EVM** | Cancun opcodes (`MCOPY`, `TSTORE`/`TLOAD`, blob ops) don't exist. Cancun bytecode deploys, then reverts with `invalid opcode`. | Keep `evm_version = "shanghai"`. `make build` runs `tools/check-shanghai.mjs`. Avoid OpenZeppelin's `*Transient` contracts. |
| **1,000-block log limit** | `eth_getLogs` over more than 1,000 blocks fails. | Use `getLogsChunked` from `@aevum-kit/aevum`, starting from your deploy block. |
| **No WebSocket RPC** | `watchContractEvent` over WS won't connect. | Poll over HTTPS (viem's default for `http()`). |
| **Explorer verification** | Not working yet. | Share addresses and the exact commit instead. |
| **Legacy transactions** | The kit's scripts and relayer send legacy (type 0) transactions, like QDay's own faucet. | `--legacy` in `forge script`, `type: "legacy"` in viem. |

## Project layout

```
contracts/
  src/
    Checkout.sol           # kit: pay-per-order, two payment modes
    InvoiceRegistry.sol    # ours: invoices, exact-amount settlement
    mocks/MockUSD8.sol     # local anvil only
  script/Deploy.s.sol      # deploys Checkout + InvoiceRegistry (+ MockUSD8 on anvil)
  test/
    Checkout.t.sol         # 11 unit tests
    InvoiceRegistry.t.sol  # 20 unit tests
    fork/
      AevumFork.t.sol            # kit: Checkout vs real tUSD8
      InvoiceRegistryFork.t.sol  # ours: registry vs real tUSD8
web/                       # Next.js app: invoices, pay, receipts, activity, setup
packages/aevum/            # chain config, ABIs (incl. InvoiceRegistry), helpers
examples/                  # TS examples: gasless pay, read payments, check setup
docs/ARCHITECTURE.md       # architecture, workflows, assumptions, roadmap
```

## Commands

```
make install        Fetch Solidity libs and JS packages
make build          Compile contracts and check they are Shanghai-safe
make test           Unit tests (local, no network)
make test-fork      Tests against the real tUSD8 on a local fork of Aevum
make anvil          Empty local chain (31337) with Aevum's EVM rules
make fork           Local copy of Aevum testnet on 127.0.0.1:8555 (chain 440050)
make deploy-local   Deploy MockUSD8 + Checkout + InvoiceRegistry to `make anvil`
make deploy-fork    Deploy Checkout + InvoiceRegistry to `make fork`
make deploy-aevum   Deploy Checkout + InvoiceRegistry to Aevum testnet (ACCOUNT=<keystore>)
make mint           `make anvil` only: mint AMOUNT MockUSD8 (TO=, CHECKOUT=, AMOUNT=)
make deal           `make fork` only: give TO AMOUNT tUSD8 and 10 tQDAY for gas
make dev            Start the web app
```

## Submitting your project

What the challenge asks for:

- **Open-source code:** a public GitHub repository with clean, readable code.
- **Aevum integration:** evidence that your app runs on QDay infrastructure — contracts on Aevum testnet (44005), with explorer links.
- **Live deployment:** a working demo, a prototype interface, or a Docker image that runs the app.
- **Documentation:** the problem you solve, your architecture, the core workflows, and the technologies you used.
- **Demo:** the top 5 projects present a 3 to 5 minute live walkthrough on a video call.

Make it easy for judges to check your on-chain activity:

- Contract addresses on Aevum testnet (`44005`), with explorer links.
- A link to the exact commit you deployed.
- A few transaction hashes that show your app working. The receipt and activity pages show them.

### Before you submit

- Submitted before the deadline. Submit early; the portal gets slow at the end.
- The repo is public and opens in a logged-out browser.
- No private keys, `.env` files or API keys in the repo or its commit history.
- A stranger can run the project from your README.
- Contracts and payments are on Aevum testnet, not another network.
- The demo link works without logging in.
- Every team member is listed and registered.
- The repo has an open-source license, and every template or snippet you reused is credited.

## FAQ

**Do I have to use Checkout?**
No. It's an example. Keep the parts you need (`packages/aevum`, the chunked log reader, the setup checker) and replace the rest. This app keeps Checkout and adds InvoiceRegistry on top of it.

**Can I use account abstraction?**
It isn't required for this challenge, and there's no officially supported bundler or paymaster. A normal wallet plus tUSD8 payments is enough. To spare users gas, use the gasless checkout in this kit (EIP-3009 with a relayer).

**Can I use Hardhat?**
Yes. Set `evmVersion: "shanghai"` in the Solidity settings, and `hardfork: "shanghai"` for the Hardhat network.

**My transaction fails with invalid opcode.**
You compiled for Cancun. See Things that differ from Ethereum.

**eth_getLogs errors on a big range.**
Split it into 1,000-block chunks with `getLogsChunked`.

**Can I deploy to Sepolia or another testnet?**
Not for the challenge. Contracts and payments must be on Aevum testnet (`44005`).

**Can I pay gas in tUSD8?**
Not out of the box: there's no public paymaster that takes tUSD8 yet. Gasless checkout (a relayer pays the tQDAY) is the way to spare users gas today.

**Which explorer?**
[explorer-test.qday.info](https://explorer-test.qday.info). explorer.qday.io is mainnet.

**Where do I ask for help?**
In the [QDay Discord](https://discord.gg/bYPhjmrSfK)'s Builder Challenge channels (verify first to see them). The team answers Monday to Friday, 10:00 to 18:00 HKT (02:00 to 10:00 UTC).

**The web faucet says "address not eligible".**
The web faucet only pays addresses that hold a little ETH, USDT or USDC on Ethereum mainnet. Use the Discord faucet instead.

## Licenses and credit

Based on [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs). The kit's `LICENSE` file is kept, and its `NOTICE.md` lists third-party dependencies. This project's own code is MIT licensed — see `LICENSE`.

- `contracts/src/Checkout.sol`, `packages/aevum`, `web/` scaffolding, `examples/`: Aevum Starter Kit (MIT, PQA Labs).
- `contracts/src/InvoiceRegistry.sol`, `contracts/test/InvoiceRegistry.t.sol`, `contracts/test/fork/InvoiceRegistryFork.t.sol`, `web/src/app/invoices/`, `web/src/lib/invoice.ts`, the registry wiring in `web/src/lib/env.ts`, `web/src/app/api/relay/route.ts` and `web/src/app/receipts/[orderId]/page.tsx`: this project (MIT).
