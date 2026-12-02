"use client";

import { getLogsChunked, invoiceRegistryAbi } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { formatUnits, getAbiItem, type Hex, type PublicClient } from "viem";
import { useAccount, useConfig, usePublicClient, useReadContracts } from "wagmi";
import { simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { useToken } from "@/components/useToken";
import { useNetwork } from "@/lib/network";
import { explain } from "@/lib/errors";
import {
  formatDue,
  formatInvoiceAmount,
  invoiceLabel,
  newInvoiceId,
  parseDueInput,
  parseInvoiceAmount,
  InvoiceStatus,
  STATUS_LABELS,
  STATUS_PILL,
} from "@/lib/invoice";

const WINDOW_BLOCKS = 5_000n;

export default function InvoicesPage() {
  const { net } = useNetwork();
  const appChain = net.chain;
  const registryAddress = net.registry;
  const checkoutAddress = net.checkout;
  const deployBlock = net.deployBlock;
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === appChain.id;
  const client = usePublicClient({ chainId: appChain.id }) as PublicClient | undefined;
  const token = useToken();

  const [onlyMine, setOnlyMine] = useState(true);
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [due, setDue] = useState("");
  const [phase, setPhase] = useState<"idle" | "working" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<Hex | null>(null);

  const invoices = useQuery({
    queryKey: ["invoice-created-logs", appChain.id, registryAddress, onlyMine ? address : null],
    enabled: Boolean(client && registryAddress),
    queryFn: async () => {
      const head = await client!.getBlockNumber();
      let from = head > WINDOW_BLOCKS ? head - WINDOW_BLOCKS + 1n : 0n;
      if (deployBlock !== undefined && deployBlock > from) from = deployBlock;
      const result = await getLogsChunked(client!, {
        address: registryAddress!,
        event: getAbiItem({ abi: invoiceRegistryAbi, name: "InvoiceCreated" }),
        args: onlyMine && address ? { merchant: address } : undefined,
        fromBlock: from,
        toBlock: head,
      });
      return [...result].reverse();
    },
  });

  const ids = (invoices.data ?? []).map((l) => l.args.invoiceId as Hex);
  const statuses = useReadContracts({
    contracts: ids.map((id) => ({
      address: registryAddress!,
      abi: invoiceRegistryAbi,
      functionName: "statusOf",
      args: [id],
      chainId: appChain.id,
    })),
    query: { enabled: Boolean(registryAddress) && ids.length > 0 },
  });

  const statusOf = (i: number): InvoiceStatus | null => {
    const r = statuses.data?.[i]?.result;
    return typeof r === "number" ? (r as InvoiceStatus) : null;
  };

  async function onCreate() {
    if (!address || !registryAddress) return;
    setError(null);
    setCreatedId(null);
    const parsed = parseInvoiceAmount(amount, token.decimals);
    if (parsed === null) {
      setError("Enter an amount greater than zero, e.g. 12.50.");
      setPhase("error");
      return;
    }
    if (new TextEncoder().encode(memo).length > 200) {
      setError("The memo is too long: at most 200 bytes.");
      setPhase("error");
      return;
    }
    const dueAt = parseDueInput(due);
    if (due && dueAt === null) {
      setError("The due date isn't valid.");
      setPhase("error");
      return;
    }
    if (dueAt !== null && dueAt * 1000 <= Date.now()) {
      setError("The due date must be in the future.");
      setPhase("error");
      return;
    }
    setPhase("working");
    try {
      const invoiceId = newInvoiceId();
      const { request } = await simulateContract(config, {
        account: address,
        address: registryAddress,
        abi: invoiceRegistryAbi,
        functionName: "createInvoice",
        args: [invoiceId, parsed, BigInt(dueAt ?? 0), memo],
        chainId: appChain.id,
      });
      const hash = await writeContract(config, request);
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: appChain.id });
      if (receipt.status !== "success") throw new Error("The transaction reverted on chain. Nothing was created.");
      setCreatedId(invoiceId);
      setPhase("done");
      setAmount("");
      setMemo("");
      setDue("");
      void invoices.refetch();
      void statuses.refetch();
    } catch (e) {
      setError(explain(e));
      setPhase("error");
    }
  }

  async function onCancel(invoiceId: Hex) {
    if (!address || !registryAddress) return;
    setError(null);
    try {
      const { request } = await simulateContract(config, {
        account: address,
        address: registryAddress,
        abi: invoiceRegistryAbi,
        functionName: "cancelInvoice",
        args: [invoiceId],
        chainId: appChain.id,
      });
      const hash = await writeContract(config, request);
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: appChain.id });
      if (receipt.status !== "success") throw new Error("The transaction reverted on chain.");
      void invoices.refetch();
      void statuses.refetch();
    } catch (e) {
      setError(explain(e));
      setPhase("error");
    }
  }

  const canCreate = onChain && Boolean(registryAddress) && phase !== "working";
  const items = invoices.data ?? [];

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Invoice Payments · InvoiceRegistry</p>
          <h1>Invoices</h1>
          <p className="lede">
            Create an invoice for any amount of {token.symbol}. The buyer pays it through Checkout, and the Paid event is the
            receipt. An invoice only counts as settled when Checkout holds a payment for exactly its amount.
          </p>
        </div>
      </div>

      <div className="row">
        <section className="card stack" aria-label="Create invoice" style={{ flex: "1 1 340px" }}>
          <h2>Create an invoice</h2>
          {!registryAddress ? (
            <p style={{ color: "var(--text-muted)" }}>
              No InvoiceRegistry is configured for {net.label}. Deploy it with <code>make deploy-local</code> /{" "}
              <code>make deploy-aevum</code>, then set <code>NEXT_PUBLIC_REGISTRY_{net.key.toUpperCase()}</code> in{" "}
              <code>web/.env.local</code>.
            </p>
          ) : !isConnected ? (
            <p style={{ color: "var(--text-muted)" }}>Connect your wallet to create an invoice as the merchant.</p>
          ) : !onChain ? (
            <p style={{ color: "var(--text-muted)" }}>
              Switch your wallet to {appChain.name} ({appChain.id}) to create an invoice.
            </p>
          ) : (
            <>
              <label className="stack" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>Amount ({token.symbol})</span>
                <input className="field" inputMode="decimal" placeholder="12.50" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              <label className="stack" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>Memo (optional, max 200 bytes)</span>
                <input className="field" placeholder="Web design — December" value={memo} onChange={(e) => setMemo(e.target.value)} />
              </label>
              <label className="stack" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>Due date (optional)</span>
                <input className="field" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
              </label>
              <p className="fine">
                The invoice id is a random 32-byte value, generated in your browser. Nobody can guess it, so nobody can mark it paid
                with a dust payment before the real buyer pays.
              </p>
              {error && (
                <div className="notice bad" role="alert">
                  <strong>Couldn&apos;t create the invoice</strong>
                  <span>{error}</span>
                </div>
              )}
              {phase === "done" && createdId && (
                <div className="notice good" role="status">
                  <strong>Invoice {invoiceLabel(createdId)} created</strong>
                  <span>
                    <Link href={`/invoices/${createdId}`}>Open it</Link> to share the payment link with your buyer.
                  </span>
                </div>
              )}
              <button type="button" className="btn big block" disabled={!canCreate} onClick={onCreate}>
                {phase === "working" ? "Check your wallet…" : "Create invoice"}
              </button>
              {!checkoutAddress && (
                <p className="fine">Checkout isn&apos;t configured on this network yet, so invoices can&apos;t be paid until it is.</p>
              )}
            </>
          )}
        </section>

        <section className="card flush" aria-label="Invoices" style={{ flex: "1.6 1 520px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", padding: "16px 20px", borderBottom: "1px solid var(--line)" }}>
            <h2 style={{ margin: 0 }}>Recent invoices</h2>
            <label style={{ display: "inline-flex", gap: 8, alignItems: "center", marginLeft: "auto", fontSize: 14, color: "var(--text-muted)" }}>
              <input type="checkbox" checked={onlyMine} disabled={!address} onChange={(e) => setOnlyMine(e.target.checked)} />
              Only mine
            </label>
          </div>

          {!registryAddress ? (
            <p className="empty">No InvoiceRegistry configured for {net.label}.</p>
          ) : invoices.isFetching && items.length === 0 ? (
            <p className="empty">Reading InvoiceCreated events…</p>
          ) : invoices.error ? (
            <p className="empty">Couldn&apos;t read invoices: {(invoices.error as Error).message}</p>
          ) : items.length === 0 ? (
            <p className="empty">
              No invoices in the last {WINDOW_BLOCKS.toLocaleString("en-US")} blocks. Create one, or switch the filter off to see
              everyone&apos;s.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th className="right">Amount</th>
                    <th>Memo</th>
                    <th>Due</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((l, i) => {
                    const id = l.args.invoiceId as Hex;
                    const st = statusOf(i);
                    const mine = address !== undefined && l.args.merchant?.toLowerCase() === address.toLowerCase();
                    return (
                      <tr key={`${l.transactionHash}-${l.logIndex}`}>
                        <td className="mono">{invoiceLabel(id)}</td>
                        <td className="right num">
                          {formatUnits(l.args.amount ?? 0n, token.decimals)} {token.symbol}
                        </td>
                        <td style={{ maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {l.args.memo || "—"}
                        </td>
                        <td>{formatDue(Number(l.args.dueAt ?? 0n))}</td>
                        <td>
                          {st === null ? (
                            <span className="fine">…</span>
                          ) : (
                            <span className={`status-pill ${STATUS_PILL[st]}`}>{STATUS_LABELS[st]}</span>
                          )}
                        </td>
                        <td style={{ display: "flex", gap: 14 }}>
                          <Link href={`/invoices/${id}`}>Open</Link>
                          {mine && st === InvoiceStatus.Unpaid && (
                            <button
                              type="button"
                              className="btn small ghost"
                              onClick={() => onCancel(id)}
                            >
                              Cancel
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {items.length > 0 && (
            <p className="fine" style={{ padding: "12px 20px" }}>
              Showing invoices from the last {WINDOW_BLOCKS.toLocaleString("en-US")} blocks. Statuses are read live from the registry.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
