# DoraHacks submission values — Aevum Builder Challenge #1

Drafted 2 Dec 2026. Submit at https://dorahacks.io/hackathon/qday before
**11 Dec 2026 15:00 WIB**. Login: DoraHacks with Google gmxbtt@gmail.com
(browser has the session).

## Project
- Name: **Invoice Payments** (repo: aevum-invoice-payments)
- Track: **Invoice Payments**
- Tagline: Create an invoice, pay in tUSD8, get an on-chain receipt — with
  dust-payment protection the kit template lacks.
- Description (draft): Merchants create invoices as unguessable bytes32 order
  ids with an exact tUSD8 amount, optional due date and memo. Buyers pay
  through the kit Checkout (standard approve + pay, or gasless EIP-3009 via
  the relayer). The Paid event is the receipt. Key improvement over the
  template: an invoice settles ONLY on an exact-amount payment — the kit's
  documented `pay(orderId, 1)` dust hole is closed, and wrong-amount payments
  never mark an invoice paid. Merchant dashboard lists invoices from
  InvoiceCreated events with live status; receipt page shows payer, amount,
  paidAt and the Paid-event tx.
- Solo team: GM XBT (gmxbtt@gmail.com), GitHub itaro9110.

## Links
- Repo: https://github.com/itaro9110/aevum-invoice-payments
  (push PENDING — GitHub App needs the user to grant it access to the repo
  first; install link sent 2 Dec 08:29 WIB)
- Deployed from commit: GitHub snapshot `2b2fb06ae14a04948b6e157b784c4aa4cc48e1ac` (sources identical to local `1ace18f`; local git history was not carried over by the snapshot push)
- Live demo: TODO (Vercel, after repo push; Root Directory `web`,
  NEXT_PUBLIC_NETWORKS=aevum, NEXT_PUBLIC_CHECKOUT_AEVUM + NEXT_PUBLIC_REGISTRY_AEVUM)

## On-chain evidence (Aevum testnet, chain 44005)
- Checkout: 0xA79F2cCB4470f5E499eA60a08888b49636AA6228
  (deploy tx 0x6fd1beb53b2f3bb23ada5d783a9835e904d66a42c4b108b55f49145b9aa61b66,
  block 4645688)
- InvoiceRegistry: 0x3BF4E9e4bf6f1d4b6D0Ec79E6Bc17c50da080C10
  (deploy tx 0xc8dce9ef5647403fe1a3c1999b39220a8230428945dc63fd0211add84a510e30,
  block 4645688)
- tUSD8: 0x456569838f1d43009A91ebA4263147Afd7233483
- Demo invoice 0xbe6a8d07ca305ff931eb7518a95bf6604cf4d876d1a6b5235f4b8fe1dc1ec61f
  (1 tUSD8): created 0x4c3693c90b32271d74f2891a6625af08927c504a98abe2e8d63effdaae34ed40
  (block 4645788); paid 0x2389050e2c91c278561af79ce83cc1935b99ad8571e9213151194480366fdcda
  (block 4645806); statusOf = Paid, paymentOf = main-burner / 1,000,000 / 1796174512
- Explorer: https://explorer-test.qday.info (contract verification not available
  yet — addresses + exact commit are the proof, per the kit docs)

## Verification
- `make check`: build + Shanghai check (6 blobs) + 31/31 unit tests pass
- `make test-fork`: 7/7 pass vs real tUSD8
- Anvil demo + fork demo scripts green (docs/anvil-demo-transcript.log,
  docs/fork-demo-transcript.log)
- Web: typecheck clean, `next build --webpack` passes (Turbopack build fails
  on a pre-existing next/font/google loader quirk on this VM only)
