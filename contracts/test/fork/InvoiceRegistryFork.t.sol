// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Checkout} from "../../src/Checkout.sol";
import {InvoiceRegistry} from "../../src/InvoiceRegistry.sol";
import {Signing} from "../Signing.sol";

interface ITUSD8 is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function authorizationState(address, bytes32) external view returns (bool);
}

/// @notice Runs InvoiceRegistry against the REAL tUSD8 on a local fork of Aevum testnet.
///         No funds needed: `deal` writes a balance into the fork only.
///
///         *** NOT RUN YET. *** Run with: make test-fork
///         (or: forge test --match-path 'test/fork/*' --fork-url aevum --evm-version shanghai)
///         It needs the live Aevum RPC (https://rpc-test.qday.info).
contract InvoiceRegistryForkTest is Test {
    ITUSD8 constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);

    Checkout checkout;
    InvoiceRegistry registry;
    address merchant;
    address buyer;

    function setUp() public {
        merchant = makeAddr("merchant");
        buyer = makeAddr("buyer");
        checkout = new Checkout(TUSD8, merchant);
        registry = new InvoiceRegistry(checkout);
        deal(address(TUSD8), buyer, 1_000e6);
    }

    function test_realTusd8_invoice_exactPay_settles() public {
        bytes32 invoiceId = keccak256("fork-invoice-1");
        vm.prank(merchant);
        registry.createInvoice(invoiceId, 25e6, uint64(block.timestamp + 1 days), "Fork invoice 25 tUSD8");

        vm.startPrank(buyer);
        TUSD8.approve(address(checkout), 25e6);
        checkout.pay(invoiceId, 25e6);
        vm.stopPrank();

        assertEq(uint8(registry.statusOf(invoiceId)), uint8(InvoiceRegistry.Status.Paid));
        assertTrue(registry.isSettled(invoiceId));
        assertEq(TUSD8.balanceOf(merchant), 25e6);
        Checkout.Payment memory p = registry.paymentOf(invoiceId);
        assertEq(p.payer, buyer);
        assertEq(p.amount, 25e6);
    }

    function test_realTusd8_invoice_dustPay_doesNotSettle_andCanCancel() public {
        bytes32 invoiceId = keccak256("fork-invoice-2");
        vm.prank(merchant);
        registry.createInvoice(invoiceId, 25e6, 0, "Fork invoice dust test");

        // The kit's known hole: pay(orderId, 1) marks the Checkout order "paid" for dust.
        // The registry must NOT count that as settled.
        vm.startPrank(buyer);
        TUSD8.approve(address(checkout), 1);
        checkout.pay(invoiceId, 1);
        vm.stopPrank();

        assertTrue(checkout.isPaid(invoiceId), "Checkout records the dust payment");
        assertEq(uint8(registry.statusOf(invoiceId)), uint8(InvoiceRegistry.Status.Unpaid));
        assertFalse(registry.isSettled(invoiceId));

        // The merchant can cancel and re-issue: the buyer can never pay this id again.
        vm.prank(merchant);
        registry.cancelInvoice(invoiceId);
        assertEq(uint8(registry.statusOf(invoiceId)), uint8(InvoiceRegistry.Status.Cancelled));
    }

    function test_realTusd8_invoice_expires() public {
        bytes32 invoiceId = keccak256("fork-invoice-3");
        vm.prank(merchant);
        registry.createInvoice(invoiceId, 10e6, uint64(block.timestamp + 1 hours), "Fork invoice expiry");

        vm.warp(block.timestamp + 1 hours + 1);
        assertEq(uint8(registry.statusOf(invoiceId)), uint8(InvoiceRegistry.Status.Expired));
    }

    function test_realTusd8_invoice_gaslessPay_settles() public {
        bytes32 invoiceId = keccak256("fork-invoice-4");
        vm.prank(merchant);
        registry.createInvoice(invoiceId, 5e6, 0, "Fork invoice gasless");

        (address buyer2, uint256 key) = makeAddrAndKey("buyer2");
        deal(address(TUSD8), buyer2, 10e6);
        uint256 deadline = block.timestamp + 1 hours;
        Signing.Auth memory a = Signing.Auth({
            from: buyer2,
            to: address(checkout),
            value: 5e6,
            validAfter: 0,
            validBefore: deadline,
            nonce: checkout.authorizationNonce(invoiceId)
        });
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, key, TUSD8.DOMAIN_SEPARATOR(), a);

        vm.prank(makeAddr("relayer"));
        checkout.payWithAuthorization(invoiceId, buyer2, 5e6, 0, deadline, v, r, s);

        assertEq(uint8(registry.statusOf(invoiceId)), uint8(InvoiceRegistry.Status.Paid));
        assertEq(TUSD8.balanceOf(merchant), 5e6);
    }
}
