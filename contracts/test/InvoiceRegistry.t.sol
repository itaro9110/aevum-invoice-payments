// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Checkout} from "../src/Checkout.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

contract InvoiceRegistryTest is Test {
    MockUSD8 token;
    Checkout checkout;
    InvoiceRegistry registry;
    address merchant = makeAddr("merchant");
    address buyer;
    address stranger = makeAddr("stranger");

    bytes32 constant INV = keccak256("invoice-1");
    uint256 constant PRICE = 25e6; // 25 tUSD8
    string constant MEMO = "Website redesign, milestone 1";

    function setUp() public {
        buyer = makeAddr("buyer");
        token = new MockUSD8();
        checkout = new Checkout(IERC20(address(token)), merchant);
        registry = new InvoiceRegistry(checkout);
        token.mint(buyer, 1_000e6);
    }

    function _create() internal {
        vm.prank(merchant);
        registry.createInvoice(INV, PRICE, 0, MEMO);
    }

    function _pay(uint256 amount) internal {
        vm.startPrank(buyer);
        token.approve(address(checkout), amount);
        checkout.pay(INV, amount);
        vm.stopPrank();
    }

    // ---------- create ----------

    function test_create_storesFieldsAndEmits() public {
        vm.expectEmit(true, true, false, true, address(registry));
        emit InvoiceRegistry.InvoiceCreated(INV, merchant, PRICE, 0, MEMO);
        vm.prank(merchant);
        registry.createInvoice(INV, PRICE, 0, MEMO);

        (InvoiceRegistry.Invoice memory inv, InvoiceRegistry.Status s) = registry.getInvoice(INV);
        assertEq(inv.merchant, merchant);
        assertEq(inv.amount, PRICE);
        assertEq(inv.dueAt, 0);
        assertEq(inv.memo, MEMO);
        assertEq(inv.createdAt, block.timestamp);
        assertFalse(inv.cancelled);
        assertEq(uint256(s), uint256(InvoiceRegistry.Status.Unpaid));
    }

    function test_create_revertsZeroAmount() public {
        vm.prank(merchant);
        vm.expectRevert(InvoiceRegistry.ZeroAmount.selector);
        registry.createInvoice(INV, 0, 0, MEMO);
    }

    function test_create_revertsMemoTooLong() public {
        string memory longMemo = new string(201);
        vm.prank(merchant);
        vm.expectRevert(InvoiceRegistry.MemoTooLong.selector);
        registry.createInvoice(INV, PRICE, 0, longMemo);
    }

    function test_create_revertsDueInPast() public {
        vm.warp(1_000);
        vm.prank(merchant);
        vm.expectRevert(InvoiceRegistry.DueInPast.selector);
        registry.createInvoice(INV, PRICE, 999, MEMO);
    }

    function test_create_revertsDuplicateId() public {
        _create();
        vm.prank(merchant);
        vm.expectRevert(abi.encodeWithSelector(InvoiceRegistry.InvoiceExists.selector, INV));
        registry.createInvoice(INV, PRICE, 0, "second try");
    }

    function test_create_allowsSameTermsDifferentId() public {
        _create();
        vm.prank(merchant);
        registry.createInvoice(keccak256("invoice-2"), PRICE, 0, MEMO);
        assertEq(uint256(registry.statusOf(keccak256("invoice-2"))), uint256(InvoiceRegistry.Status.Unpaid));
    }

    // ---------- pay / settle ----------

    function test_pay_exactAmountSettles() public {
        _create();
        _pay(PRICE);
        assertTrue(registry.isSettled(INV));
        assertEq(uint256(registry.statusOf(INV)), uint256(InvoiceRegistry.Status.Paid));
        Checkout.Payment memory p = registry.paymentOf(INV);
        assertEq(p.payer, buyer);
        assertEq(p.amount, PRICE);
        assertEq(token.balanceOf(merchant), PRICE);
    }

    function test_pay_wrongAmountDoesNotSettle() public {
        _create();
        // The kit's known hole: pay(orderId, 1) marks the ORDER paid in Checkout,
        // but the INVOICE must stay unpaid.
        _pay(1);
        assertTrue(checkout.isPaid(INV));
        assertFalse(registry.isSettled(INV));
        assertEq(uint256(registry.statusOf(INV)), uint256(InvoiceRegistry.Status.Unpaid));
    }

    function test_pay_twiceRevertsAlreadyPaid() public {
        _create();
        _pay(PRICE);
        vm.startPrank(buyer);
        token.approve(address(checkout), PRICE);
        vm.expectRevert(abi.encodeWithSelector(Checkout.AlreadyPaid.selector, INV));
        checkout.pay(INV, PRICE);
        vm.stopPrank();
    }

    // ---------- cancel ----------

    function test_cancel_byMerchant() public {
        _create();
        vm.expectEmit(true, true, false, true, address(registry));
        emit InvoiceRegistry.InvoiceCancelled(INV, merchant);
        vm.prank(merchant);
        registry.cancelInvoice(INV);
        assertEq(uint256(registry.statusOf(INV)), uint256(InvoiceRegistry.Status.Cancelled));
    }

    function test_cancel_afterWrongAmountPaymentAllowed() public {
        _create();
        _pay(1); // dust payment: invoice never settled
        vm.prank(merchant);
        registry.cancelInvoice(INV);
        assertEq(uint256(registry.statusOf(INV)), uint256(InvoiceRegistry.Status.Cancelled));
    }

    function test_cancel_byNonMerchantReverts() public {
        _create();
        vm.prank(stranger);
        vm.expectRevert(InvoiceRegistry.NotMerchant.selector);
        registry.cancelInvoice(INV);
    }

    function test_cancel_settledReverts() public {
        _create();
        _pay(PRICE);
        vm.prank(merchant);
        vm.expectRevert(abi.encodeWithSelector(InvoiceRegistry.AlreadySettled.selector, INV));
        registry.cancelInvoice(INV);
    }

    function test_cancel_twiceReverts() public {
        _create();
        vm.prank(merchant);
        registry.cancelInvoice(INV);
        vm.prank(merchant);
        vm.expectRevert(InvoiceRegistry.NotUnpaid.selector);
        registry.cancelInvoice(INV);
    }

    function test_cancel_unknownReverts() public {
        vm.prank(merchant);
        vm.expectRevert(abi.encodeWithSelector(InvoiceRegistry.InvoiceNotFound.selector, INV));
        registry.cancelInvoice(INV);
    }

    // ---------- expiry ----------

    function test_expired_afterDueDate() public {
        vm.prank(merchant);
        registry.createInvoice(INV, PRICE, uint64(block.timestamp + 1 hours), MEMO);
        assertEq(uint256(registry.statusOf(INV)), uint256(InvoiceRegistry.Status.Unpaid));
        vm.warp(block.timestamp + 2 hours);
        assertEq(uint256(registry.statusOf(INV)), uint256(InvoiceRegistry.Status.Expired));
    }

    function test_paidBeforeDueStaysPaidAfterDue() public {
        vm.prank(merchant);
        registry.createInvoice(INV, PRICE, uint64(block.timestamp + 1 hours), MEMO);
        _pay(PRICE);
        vm.warp(block.timestamp + 2 hours);
        assertEq(uint256(registry.statusOf(INV)), uint256(InvoiceRegistry.Status.Paid));
    }

    function test_statusOf_unknownReverts() public {
        vm.expectRevert(abi.encodeWithSelector(InvoiceRegistry.InvoiceNotFound.selector, INV));
        registry.statusOf(INV);
    }

    function test_constructor_rejectsZeroCheckout() public {
        vm.expectRevert(InvoiceRegistry.ZeroAddress.selector);
        new InvoiceRegistry(Checkout(address(0)));
    }

    function testFuzz_createPaySettles(bytes32 invoiceId, uint256 amount) public {
        vm.assume(invoiceId != bytes32(0));
        amount = bound(amount, 1, 1_000e6);
        vm.prank(merchant);
        registry.createInvoice(invoiceId, amount, 0, "fuzz");
        vm.startPrank(buyer);
        token.approve(address(checkout), amount);
        checkout.pay(invoiceId, amount);
        vm.stopPrank();
        assertTrue(registry.isSettled(invoiceId));
    }
}
