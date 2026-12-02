import { formatUnits, keccak256, parseUnits, toHex, type Hex } from "viem";

/**
 * Invoice helpers. An invoice id is a random 32-byte value, generated in the browser, and
 * doubles as the Checkout `orderId`. It is unguessable on purpose: the kit's Checkout lets
 * anyone pay any order id with any amount, so a predictable id would let someone else mark
 * an invoice "paid" with dust before the real buyer pays. The registry only counts an
 * exact-amount payment as settled, but a random id keeps the receipt unambiguous too.
 */
export function newInvoiceId(): Hex {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return keccak256(toHex(bytes));
}

/** Short, human-friendly label for a bytes32 invoice id. */
export function invoiceLabel(invoiceId: Hex): string {
  return `#${invoiceId.slice(2, 6).toUpperCase()}-${invoiceId.slice(-4).toUpperCase()}`;
}

export enum InvoiceStatus {
  Unpaid = 0,
  Paid = 1,
  Cancelled = 2,
  Expired = 3,
}

export const STATUS_LABELS: Record<InvoiceStatus, string> = {
  [InvoiceStatus.Unpaid]: "Unpaid",
  [InvoiceStatus.Paid]: "Paid",
  [InvoiceStatus.Cancelled]: "Cancelled",
  [InvoiceStatus.Expired]: "Expired",
};

/** CSS class for the status pill, matching the kit's `status-pill` styles. */
export const STATUS_PILL: Record<InvoiceStatus, string> = {
  [InvoiceStatus.Unpaid]: "warn",
  [InvoiceStatus.Paid]: "good",
  [InvoiceStatus.Cancelled]: "",
  [InvoiceStatus.Expired]: "warn",
};

/** Parse a decimal tUSD8 amount ("12.50") into base units (6 decimals). Returns null when invalid. */
export function parseInvoiceAmount(value: string, decimals = 6): bigint | null {
  const v = value.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(v)) return null;
  try {
    const n = parseUnits(v, decimals);
    return n > 0n ? n : null;
  } catch {
    return null;
  }
}

export function formatInvoiceAmount(amount: bigint, decimals = 6): string {
  return formatUnits(amount, decimals);
}

/** "2026-12-31T23:59" (datetime-local input) -> unix seconds. Null when empty/invalid. */
export function parseDueInput(value: string): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
}

export function formatDue(dueAt: number): string {
  if (dueAt === 0) return "No due date";
  return new Date(dueAt * 1000).toLocaleString();
}
