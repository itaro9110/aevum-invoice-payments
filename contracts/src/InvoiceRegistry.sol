// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Checkout} from "./Checkout.sol";

/// @title InvoiceRegistry
/// @notice Merchant invoices paid in tUSD8 through the kit's Checkout contract.
///
/// How it works:
///   1. A merchant calls `createInvoice` with an amount, an optional due date and a short
///      memo. The invoice id is a random `bytes32` the app generates (unguessable, like the
///      kit's order ids), and doubles as the Checkout `orderId`.
///   2. The buyer pays through `Checkout.pay` (or gasless `payWithAuthorization`). The
///      `Paid` event is the receipt, exactly as in the starter kit.
///   3. An invoice counts as settled ONLY when Checkout records a payment for its id with
///      EXACTLY the invoiced amount. This closes the kit's known hole where
///      `pay(orderId, 1)` marks any order "paid" for 0.000001 tUSD8: a dust payment leaves
///      the invoice Unpaid, and the merchant can cancel it and re-issue.
///
/// Status is derived on read, never stored twice: the registry is the source of truth for
/// the invoice, Checkout is the source of truth for the money. Cancelling a settled
/// invoice is impossible; cancelling after a wrong-amount payment is allowed (the buyer
/// can never pay that id again, so the merchant re-issues a fresh invoice).
contract InvoiceRegistry {
    enum Status {
        Unpaid,
        Paid,
        Cancelled,
        Expired
    }

    struct Invoice {
        address merchant;
        uint256 amount; // tUSD8 base units (6 decimals)
        uint64 dueAt; // 0 = no expiry
        string memo; // short description, at most 200 bytes
        uint64 createdAt;
        bool cancelled;
    }

    /// Max memo length, in bytes. Keeps invoice creation cheap and the UI tidy.
    uint256 public constant MAX_MEMO_BYTES = 200;

    Checkout public immutable checkout;

    mapping(bytes32 invoiceId => Invoice) private _invoices;

    event InvoiceCreated(
        bytes32 indexed invoiceId, address indexed merchant, uint256 amount, uint64 dueAt, string memo
    );
    event InvoiceCancelled(bytes32 indexed invoiceId, address indexed merchant);

    error InvoiceExists(bytes32 invoiceId);
    error InvoiceNotFound(bytes32 invoiceId);
    error ZeroAmount();
    error MemoTooLong();
    error DueInPast();
    error NotMerchant();
    error NotUnpaid();
    error AlreadySettled(bytes32 invoiceId);
    error ZeroAddress();

    constructor(Checkout checkout_) {
        if (address(checkout_) == address(0)) revert ZeroAddress();
        checkout = checkout_;
    }

    /// @notice Create an invoice. `invoiceId` is chosen by the caller (random 32 bytes).
    function createInvoice(bytes32 invoiceId, uint256 amount, uint64 dueAt, string calldata memo) external {
        if (amount == 0) revert ZeroAmount();
        if (bytes(memo).length > MAX_MEMO_BYTES) revert MemoTooLong();
        if (dueAt != 0 && dueAt <= block.timestamp) revert DueInPast();
        if (_invoices[invoiceId].merchant != address(0)) revert InvoiceExists(invoiceId);

        _invoices[invoiceId] = Invoice({
            merchant: msg.sender,
            amount: amount,
            dueAt: dueAt,
            memo: memo,
            createdAt: uint64(block.timestamp),
            cancelled: false
        });
        emit InvoiceCreated(invoiceId, msg.sender, amount, dueAt, memo);
    }

    /// @notice Cancel an unpaid invoice. Only its merchant can. A settled invoice can never
    /// be cancelled; a wrong-amount payment does not settle, so it can be cancelled.
    function cancelInvoice(bytes32 invoiceId) external {
        Invoice storage inv = _invoices[invoiceId];
        if (inv.merchant == address(0)) revert InvoiceNotFound(invoiceId);
        if (inv.merchant != msg.sender) revert NotMerchant();
        if (inv.cancelled) revert NotUnpaid();
        if (_settled(inv, invoiceId)) revert AlreadySettled(invoiceId);
        inv.cancelled = true;
        emit InvoiceCancelled(invoiceId, msg.sender);
    }

    /// @notice The invoice terms, plus its current status (derived from Checkout + the clock).
    function getInvoice(bytes32 invoiceId) external view returns (Invoice memory invoice, Status status) {
        invoice = _invoices[invoiceId];
        if (invoice.merchant == address(0)) revert InvoiceNotFound(invoiceId);
        status = _status(invoice, invoiceId);
    }

    /// @notice Current status of an invoice.
    function statusOf(bytes32 invoiceId) external view returns (Status) {
        Invoice memory inv = _invoices[invoiceId];
        if (inv.merchant == address(0)) revert InvoiceNotFound(invoiceId);
        return _status(inv, invoiceId);
    }

    /// @notice True when Checkout holds a payment for this invoice with exactly its amount.
    function isSettled(bytes32 invoiceId) external view returns (bool) {
        Invoice memory inv = _invoices[invoiceId];
        if (inv.merchant == address(0)) revert InvoiceNotFound(invoiceId);
        return _settled(inv, invoiceId);
    }

    /// @notice The raw Checkout payment for an invoice id (payer, time, amount). Zero payer
    /// means no payment was ever recorded.
    function paymentOf(bytes32 invoiceId) external view returns (Checkout.Payment memory) {
        return checkout.paymentOf(invoiceId);
    }

    function _status(Invoice memory inv, bytes32 invoiceId) internal view returns (Status) {
        if (inv.cancelled) return Status.Cancelled;
        if (_settled(inv, invoiceId)) return Status.Paid;
        if (inv.dueAt != 0 && block.timestamp > inv.dueAt) return Status.Expired;
        return Status.Unpaid;
    }

    function _settled(Invoice memory inv, bytes32 invoiceId) internal view returns (bool) {
        Checkout.Payment memory p = checkout.paymentOf(invoiceId);
        return p.payer != address(0) && p.amount == inv.amount;
    }
}
