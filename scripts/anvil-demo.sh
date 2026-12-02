#!/bin/bash
# Anvil demo: create invoice -> pay exact MockUSD8 -> receipt shows Paid.
# Plus the dust-payment case: pay 1 base unit -> invoice stays Unpaid -> merchant cancels.
# Local chain only (anvil on 127.0.0.1:8545, chain 31337). No live RPC, no real keys.
# Usage: ./scripts/anvil-demo.sh   (start `make anvil` in another terminal first)
set -euo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
cd "$(dirname "$0")/.."

RPC=http://127.0.0.1:8545
MERCHANT=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266   # anvil account 0 (deployer)
BUYER=0x70997970C51812dc3A010C7d01b50e0d17dc79C8      # anvil account 1

echo "== deploy =="
DEPLOY_OUT=$(make deploy-local 2>&1)
echo "$DEPLOY_OUT"
TOKEN=$(echo "$DEPLOY_OUT" | grep -E '^\s+token\s+0x' | awk '{print $2}')
CHECKOUT=$(echo "$DEPLOY_OUT" | grep -E '^\s+Checkout\s+0x' | awk '{print $2}')
REGISTRY=$(echo "$DEPLOY_OUT" | grep -E '^\s+Registry\s+0x' | awk '{print $2}')
echo "TOKEN=$TOKEN CHECKOUT=$CHECKOUT REGISTRY=$REGISTRY"

echo "== mint 100 MockUSD8 to buyer =="
make mint TO=$BUYER CHECKOUT=$CHECKOUT AMOUNT=100

echo "== create invoice 25 tUSD8 =="
ID1=0x$(openssl rand -hex 32)
echo "invoiceId=$ID1"
cast send "$REGISTRY" "createInvoice(bytes32,uint256,uint64,string)" "$ID1" 25000000 0 "Anvil demo invoice" \
  --rpc-url $RPC --unlocked --from $MERCHANT

echo "== buyer approves exact amount + pays =="
cast send "$TOKEN" "approve(address,uint256)" "$CHECKOUT" 25000000 --rpc-url $RPC --unlocked --from $BUYER
cast send "$CHECKOUT" "pay(bytes32,uint256)" "$ID1" 25000000 --rpc-url $RPC --unlocked --from $BUYER

echo "== verify: status should be 1 (Paid) =="
S1=$(cast call "$REGISTRY" "statusOf(bytes32)(uint8)" "$ID1" --rpc-url $RPC | awk '{print $1}')
echo "$S1"
[ "$S1" = "1" ] || { echo "FAIL: status is $S1, expected 1 (Paid)"; exit 1; }
echo "== verify: payment record (payer, paidAt, amount) =="
cast call "$CHECKOUT" "paymentOf(bytes32)(address,uint64,uint256)" "$ID1" --rpc-url $RPC
echo "== verify: merchant MockUSD8 balance should be 1025000000 (1,000 deploy mint + 25 paid) =="
BAL=$(cast call "$TOKEN" "balanceOf(address)(uint256)" $MERCHANT --rpc-url $RPC | awk '{print $1}')
echo "$BAL"
[ "$BAL" = "1025000000" ] || { echo "FAIL: merchant balance is $BAL, expected 1025000000"; exit 1; }

echo "== dust case: create invoice 10 tUSD8, pay 1 base unit =="
ID2=0x$(openssl rand -hex 32)
echo "invoiceId=$ID2"
cast send "$REGISTRY" "createInvoice(bytes32,uint256,uint64,string)" "$ID2" 10000000 0 "Dust test invoice" \
  --rpc-url $RPC --unlocked --from $MERCHANT
cast send "$TOKEN" "approve(address,uint256)" "$CHECKOUT" 1 --rpc-url $RPC --unlocked --from $BUYER
cast send "$CHECKOUT" "pay(bytes32,uint256)" "$ID2" 1 --rpc-url $RPC --unlocked --from $BUYER
echo "== verify: status should be 0 (Unpaid) despite Checkout recording the dust =="
S2=$(cast call "$REGISTRY" "statusOf(bytes32)(uint8)" "$ID2" --rpc-url $RPC | awk '{print $1}')
echo "$S2"
[ "$S2" = "0" ] || { echo "FAIL: status is $S2, expected 0 (Unpaid)"; exit 1; }
echo "== merchant cancels the dust-paid invoice =="
cast send "$REGISTRY" "cancelInvoice(bytes32)" "$ID2" --rpc-url $RPC --unlocked --from $MERCHANT
echo "== verify: status should be 2 (Cancelled) =="
S3=$(cast call "$REGISTRY" "statusOf(bytes32)(uint8)" "$ID2" --rpc-url $RPC | awk '{print $1}')
echo "$S3"
[ "$S3" = "2" ] || { echo "FAIL: status is $S3, expected 2 (Cancelled)"; exit 1; }

echo "== ANVIL DEMO DONE =="
