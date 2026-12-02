"use client";

import { addressUrl, authorizationWindow, checkoutAbi, checkoutTypedData, erc20Abi, getLogsChunked, invoiceRegistryAbi, txUrl } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { formatUnits, getAbiItem, isHex, type Hash, type Hex, type PublicClient } from "viem";
import { useAccount, useConfig, usePublicClient, useReadContract } from "wagmi";
import { readContract, signTypedData, simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { CheckIcon } from "@/components/Icons";
import { useToken } from "@/components/useToken";
import { useNetwork } from "@/lib/network";
import { explain } from "@/lib/errors";
import { short } from "@/lib/order";
import { formatDue, invoiceLabel, InvoiceStatus, STATUS_LABELS, STATUS_PILL } from "@/lib/invoice";

type Mode = "gasless" | "standard";
type Phase = "idle" | "working" | "done" | "error";

const STEPS: Record<Mode, { title: string; who: string }[]> = {
  gasless: [
    { title: "Sign payment authorization", who: "EIP-3009 · your wallet signs, no gas" },
    { title: "Relayer submits transaction", who: "payWithAuthorization · the relayer pays gas" },
    { title: "Confirmed on Aevum", who: "The Paid event is your receipt" },
  ],
  standard: [
    { title: "Approve tUSD8", who: "approve(Checkout, exact invoice amount) · you pay gas" },
    { title: "Pay invoice", who: "Checkout.pay(invoiceId, amount) · you pay gas" },
    { title: "Confirmed on Aevum", who: "The Paid event is your receipt" },
  ],
};

const ZERO = "0x0000000000000000000000000000000000000000";

export default function InvoiceDetailPage() {
  const { net } = useNetwork();
  const appChain = net.chain;
  const registryAddress = net.registry;
  const checkoutAddress = net.checkout;
  const hasExplorer = net.hasExplorer;
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === appChain.id;
  const client = usePublicClient({ chainId: appChain.id }) as PublicClient | undefined;
  const token = useToken();
  const params = useParams<{ invoiceId: string }>();
  const invoiceId = params.invoiceId;
  const validId = isHex(invoiceId) && invoiceId.length === 66;

  const [mode, setMode] = useState<Mode>("gasless");
  const [step, setStep] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<Hash | null>(null);
  const [block, setBlock] = useState<bigint | null>(null);
  const [cancelPhase, setCancelPhase] = useState<"idle" | "working" | "error">("idle");

  const relay = useQuery({
    queryKey: ["relay-status", appChain.id],
    queryFn: async () => (await fetch(`/api/relay?chainId=${appChain.id}`)).json() as Promise<{ enabled: boolean; relayer: string | null }>,
  });
  const gaslessAvailable = relay.data?.enabled ?? false;
  useEffect(() => {
    if (relay.data) setMode(relay.data.enabled ? "gasless" : "standard");
  }, [relay.data]);

  const invoice = useReadContract({
    address: registryAddress,
    abi: invoiceRegistryAbi,
    functionName: "getInvoice",
    args: validId ? [invoiceId as Hex] : undefined,
    chainId: appChain.id,
    query: { enabled: validId && Boolean(registryAddress) },
  });

  const data = invoice.data;
  const inv = data?.[0];
  const status = data?.[1] as InvoiceStatus | undefined;
  const amount = inv?.amount ?? 0n;
  const isMerchant = address !== undefined && inv !== undefined && inv.merchant.toLowerCase() === address.toLowerCase();

  const payment = useReadContract({
    address: checkoutAddress,
    abi: checkoutAbi,
    functionName: "paymentOf",
    args: validId ? [invoiceId as Hex] : undefined,
    chainId: appChain.id,
    query: { enabled: validId && Boolean(checkoutAddress) && status === InvoiceStatus.Paid },
  });

  // The Paid event for this invoice, so the receipt can link to the exact transaction.
  const paidLog = useQuery({
    queryKey: ["invoice-paid-log", appChain.id, checkoutAddress, invoiceId],
    enabled: Boolean(client && checkoutAddress && validId && status === InvoiceStatus.Paid),
    queryFn: async () => {
      const head = await client!.getBlockNumber();
      const from = head > 20_000n ? head - 20_000n + 1n : 0n;
      const logs = await getLogsChunked(client!, {
        address: checkoutAddress!,
        event: getAbiItem({ abi: checkoutAbi, name: "Paid" }),
        args: { orderId: invoiceId as Hex },
        fromBlock: from,
        toBlock: head,
      });
      return logs[0] ?? null;
    },
  });

  const balance = useReadContract({
    address: token.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: appChain.id,
    query: { enabled: onChain && Boolean(token.address) },
  });
  const enoughBalance = balance.data === undefined || balance.data >= amount;
  const busy = phase === "working";

  function reset(nextMode = mode) {
    setMode(nextMode);
    setStep(0);
    setPhase("idle");
    setError(null);
    setTxHash(null);
    setBlock(null);
  }

  /** Stop before any signature or gas is spent if this invoice isn't payable. */
  async function assertPayable() {
    if (!registryAddress || !checkoutAddress) return;
    const st = await readContract(config, { address: registryAddress, abi: invoiceRegistryAbi, functionName: "statusOf", args: [invoiceId as Hex], chainId: appChain.id });
    if (st !== InvoiceStatus.Unpaid) throw new Error(`This invoice is ${STATUS_LABELS[st as InvoiceStatus].toLowerCase()}. It can't be paid.`);
    const paid = await readContract(config, { address: checkoutAddress, abi: checkoutAbi, functionName: "isPaid", args: [invoiceId as Hex], chainId: appChain.id });
    if (paid) throw new Error("This invoice is already paid on Checkout.");
  }

  async function payGasless() {
    if (!address || !checkoutAddress || !token.address) return;
    await assertPayable();
    const nonce = await readContract(config, { address: checkoutAddress, abi: checkoutAbi, functionName: "authorizationNonce", args: [invoiceId as Hex], chainId: appChain.id });
    const { validAfter, validBefore } = authorizationWindow(600);
    const signature = await signTypedData(config, {
      account: address,
      ...checkoutTypedData(appChain.id, token.address, { from: address, to: checkoutAddress, value: amount, validAfter, validBefore, nonce }),
    });
    setStep(1);
    const res = await fetch("/api/relay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chainId: appChain.id,
        orderId: invoiceId,
        from: address,
        amount: amount.toString(),
        validAfter: validAfter.toString(),
        validBefore: validBefore.toString(),
        signature,
      }),
    });
    const data = (await res.json()) as { hash?: Hash; error?: string };
    if (!res.ok || !data.hash) throw new Error(data.error ?? "The relayer didn't accept the payment.");
    setTxHash(data.hash);
    setStep(2);
    return data.hash;
  }

  async function payStandard() {
    if (!address || !checkoutAddress || !token.address) return;
    await assertPayable();
    // Approve exactly the invoice amount, never an unlimited amount.
    const allowance = await readContract(config, { address: token.address, abi: erc20Abi, functionName: "allowance", args: [address, checkoutAddress], chainId: appChain.id });
    if (allowance < amount) {
      const approveHash = await writeContract(config, { address: token.address, abi: erc20Abi, functionName: "approve", args: [checkoutAddress, amount], chainId: appChain.id });
      await waitForTransactionReceipt(config, { hash: approveHash, chainId: appChain.id });
    }
    setStep(1);
    const { request } = await simulateContract(config, { account: address, address: checkoutAddress, abi: checkoutAbi, functionName: "pay", args: [invoiceId as Hex, amount], chainId: appChain.id });
    const hash = await writeContract(config, request);
    setTxHash(hash);
    setStep(2);
    return hash;
  }

  async function onPay() {
    setError(null);
    setPhase("working");
    setStep(0);
    try {
      const hash = mode === "gasless" ? await payGasless() : await payStandard();
      if (!hash) throw new Error("Connect your wallet first.");
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: appChain.id });
      if (receipt.status !== "success") throw new Error("The transaction reverted on chain. Nothing was charged.");
      setBlock(receipt.blockNumber);
      setStep(3);
      setPhase("done");
      balance.refetch();
      void invoice.refetch();
      void payment.refetch();
    } catch (e) {
      setError(explain(e));
      setPhase("error");
    }
  }

  async function onCancel() {
    if (!address || !registryAddress) return;
    setCancelPhase("working");
    setError(null);
    try {
      const { request } = await simulateContract(config, {
        account: address,
        address: registryAddress,
        abi: invoiceRegistryAbi,
        functionName: "cancelInvoice",
        args: [invoiceId as Hex],
        chainId: appChain.id,
      });
      const hash = await writeContract(config, request);
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: appChain.id });
      if (receipt.status !== "success") throw new Error("The transaction reverted on chain.");
      setCancelPhase("idle");
      void invoice.refetch();
    } catch (e) {
      setError(explain(e));
      setCancelPhase("error");
    }
  }

  if (!validId) {
    return (
      <main className="shell">
        <h1>Invoice not found</h1>
        <p className="lede">That invoice id isn&apos;t valid. Invoice ids are 32-byte hex values (0x + 64 characters).</p>
      </main>
    );
  }

  const cta = (() => {
    if (!isConnected) return "Connect a wallet to pay";
    if (!onChain) return "Switch network to pay";
    if (!checkoutAddress) return "Deploy Checkout first";
    if (phase === "done") return "Paid";
    if (phase === "error") return mode === "gasless" ? "Sign again" : "Try again";
    if (busy) return ["Check your wallet…", mode === "gasless" ? "Waiting for relayer…" : "Check your wallet…", "Confirming…"][step] ?? "Working…";
    return mode === "gasless" ? `Sign & pay ${formatUnits(amount, token.decimals)} ${token.symbol}` : `Approve & pay ${formatUnits(amount, token.decimals)} ${token.symbol}`;
  })();
  const ctaDisabled = !onChain || !checkoutAddress || busy || status !== InvoiceStatus.Unpaid || (!enoughBalance && phase !== "done");
  const receiptTx = paidLog.data?.transactionHash ?? txHash ?? undefined;
  const p = payment.data;
  const paid = Boolean(p && p.payer !== ZERO);

  return (
    <main className="shell" style={{ maxWidth: 860 }}>
      <div className="page-head">
        <div>
          <p className="eyebrow">Invoice · read from {appChain.name}</p>
          <h1>Invoice {invoiceLabel(invoiceId as Hex)}</h1>
        </div>
        {status !== undefined && <span className={`status-pill ${STATUS_PILL[status]}`}>{STATUS_LABELS[status]}</span>}
      </div>

      {!registryAddress ? (
        <section className="card stack">
          <span className="status-pill warn">Can&apos;t check</span>
          <p style={{ color: "var(--text-muted)" }}>No InvoiceRegistry is configured for {appChain.name} in this app.</p>
        </section>
      ) : invoice.isLoading ? (
        <p className="empty">Reading InvoiceRegistry.getInvoice…</p>
      ) : invoice.isError || !inv ? (
        <section className="card stack">
          <span className="status-pill warn">Invoice not found</span>
          <p style={{ color: "var(--text-muted)" }}>
            No invoice with this id exists on {appChain.name}. It may live on another network — check the network switcher.
          </p>
          <p>
            <Link href="/invoices">Back to invoices</Link>
          </p>
        </section>
      ) : (
        <div className="row">
          <section className="card stack" aria-label="Invoice" style={{ flex: "1 1 340px" }}>
            <div className="receipt-amount">
              {formatUnits(amount, token.decimals)} <small style={{ fontSize: "0.4em", color: "var(--text-muted)" }}>{token.symbol}</small>
            </div>
            <dl className="kv" style={{ fontSize: 13 }}>
              <dt>Invoice id</dt>
              <dd>{invoiceId}</dd>
              <dt>Merchant</dt>
              <dd>{hasExplorer ? <a href={addressUrl(inv.merchant)} target="_blank" rel="noreferrer">{inv.merchant}</a> : inv.merchant}</dd>
              <dt>Memo</dt>
              <dd>{inv.memo || "—"}</dd>
              <dt>Due</dt>
              <dd>{formatDue(Number(inv.dueAt))}</dd>
              <dt>Created</dt>
              <dd>{new Date(Number(inv.createdAt) * 1000).toLocaleString()}</dd>
              <dt>Registry</dt>
              <dd>{registryAddress}</dd>
              <dt>Checkout</dt>
              <dd>{checkoutAddress ? short(checkoutAddress) : "not deployed"}</dd>
              {status === InvoiceStatus.Paid && paid && (
                <>
                  <dt>Paid by</dt>
                  <dd>{p!.payer}</dd>
                  <dt>Paid at</dt>
                  <dd>{new Date(Number(p!.paidAt) * 1000).toLocaleString()}</dd>
                </>
              )}
            </dl>
            {status === InvoiceStatus.Paid && (
              <div className="notice good" role="status">
                <strong>Settled on chain</strong>
                <span style={{ display: "flex", gap: 16 }}>
                  {receiptTx && hasExplorer && (
                    <a href={txUrl(receiptTx)} target="_blank" rel="noreferrer">
                      Explorer
                    </a>
                  )}
                  <Link href={`/receipts/${invoiceId}?tx=${receiptTx ?? ""}&chain=${appChain.id}`}>View receipt</Link>
                </span>
              </div>
            )}
            {status === InvoiceStatus.Unpaid && isMerchant && (
              <button type="button" className="btn ghost small" disabled={cancelPhase === "working"} onClick={onCancel}>
                {cancelPhase === "working" ? "Cancelling…" : "Cancel invoice"}
              </button>
            )}
            {status === InvoiceStatus.Expired && (
              <p className="fine">Past its due date and unpaid. The merchant can create a fresh invoice.</p>
            )}
          </section>

          {status === InvoiceStatus.Unpaid && (
            <section className="card stack" aria-label="Payment" style={{ flex: "1.3 1 420px" }}>
              <h2>Pay this invoice</h2>
              <div className="modes" role="radiogroup" aria-label="Payment mode">
                {(
                  [
                    { id: "gasless", title: "Gasless", tag: "EIP-3009", desc: gaslessAvailable ? "Sign once. A relayer submits it. You need no tQDAY." : "Off: set RELAYER_PRIVATE_KEY in web/.env.local to enable." },
                    { id: "standard", title: "Standard", tag: "approve + pay", desc: "Two wallet transactions. You pay gas in tQDAY." },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    className="mode"
                    aria-checked={mode === m.id}
                    disabled={busy || (m.id === "gasless" && !gaslessAvailable)}
                    onClick={() => reset(m.id)}
                  >
                    <span className="mode-top">
                      {m.title}
                      <span className="tag">{m.tag}</span>
                    </span>
                    <span className="mode-desc">{m.desc}</span>
                  </button>
                ))}
              </div>

              <ol className="steps">
                {STEPS[mode].map((s, i) => {
                  const done = step > i;
                  const active = busy && step === i;
                  return (
                    <li key={s.title} className={`step ${done ? "done" : active ? "active" : ""}`}>
                      <div className="step-dot">{done ? <CheckIcon /> : i + 1}</div>
                      <div className="step-body">
                        <div className="step-top">
                          <span className="step-title">{s.title}</span>
                          <span className="step-state">{done ? "Done" : active ? "In progress…" : "Waiting"}</span>
                        </div>
                        <p className="step-who">{s.who}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>

              {!enoughBalance && phase !== "done" && (
                <div className="notice warn" role="status">
                  <strong>Not enough {token.symbol}</strong>
                  <span>
                    This invoice needs {formatUnits(amount, token.decimals)} {token.symbol}. See the <Link href="/">Setup</Link> page for
                    how to get test tokens.
                  </span>
                </div>
              )}

              {error && (
                <div className="notice bad" role="alert">
                  <strong>Payment didn&apos;t go through</strong>
                  <span>{error}</span>
                </div>
              )}

              {phase === "done" && txHash && (
                <div className="notice good" role="status">
                  <div className="row-between">
                    <strong>
                      Paid {formatUnits(amount, token.decimals)} {token.symbol}
                      {block !== null ? ` · confirmed in block ${block.toLocaleString("en-US")}` : ""}
                    </strong>
                    <span style={{ display: "flex", gap: 16 }}>
                      {hasExplorer && (
                        <a href={txUrl(txHash)} target="_blank" rel="noreferrer">
                          Explorer
                        </a>
                      )}
                      <Link href={`/receipts/${invoiceId}?tx=${txHash}&chain=${appChain.id}`}>View receipt</Link>
                    </span>
                  </div>
                </div>
              )}

              <button type="button" className="btn big block" disabled={ctaDisabled} onClick={onPay}>
                {cta}
              </button>
              <p className="fine">
                {mode === "gasless"
                  ? "The signature is valid for 10 minutes, for this exact amount, and only for this invoice."
                  : "The approval is for the exact invoice amount, never unlimited."}
              </p>
            </section>
          )}
        </div>
      )}

      <p className="fine">
        This page trusts nothing but the chain: it calls <code>InvoiceRegistry.getInvoice</code> and checks the amount against the
        payment in <code>Checkout</code>. A dust payment never settles an invoice.{" "}
        <Link href="/invoices">Back to invoices</Link>
      </p>
    </main>
  );
}
