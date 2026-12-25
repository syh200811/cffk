<template>
  <main class="min-h-screen bg-transparent text-white">
    <header class="fixed inset-x-0 top-0 z-50 border-b border-white/10 bg-[#0a0524] text-white shadow-none">
      <div class="mx-auto flex min-h-16 max-w-2xl items-center justify-between gap-2 px-4 sm:px-5">
        <StorefrontBrand />
        <PublicNav />
      </div>
    </header>

    <section class="mx-auto max-w-2xl px-5 pb-12 pt-26">
      <Card>
        <CardHeader>
          <CardTitle>{{ messages.checkout.title }}</CardTitle>
          <CardDescription>{{ order ? t(messages.checkout.orderNumber, { orderNo: order.orderNo }) : messages.checkout.confirming }}</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-6">
          <template v-if="error">
            <Alert variant="destructive"><AlertTitle>{{ messages.checkout.notPayableTitle }}</AlertTitle><AlertDescription>{{ error }}</AlertDescription></Alert>
            <form v-if="orderNotFound && orderNo" class="grid gap-2" novalidate @submit.prevent="retryWithEmail">
              <label class="grid gap-1.5 text-sm font-medium" for="checkout-retry-email">{{ messages.checkout.emailRetryLabel }}
                <Input id="checkout-retry-email" v-model="retryEmail" type="email" autocomplete="email" class="h-11 text-base" />
              </label>
              <p class="text-xs leading-5 text-muted-foreground">{{ messages.checkout.emailRetryHint }}</p>
              <Button type="submit" size="lg" class="w-full" :disabled="retrying || !retryEmail.trim()">{{ retrying ? messages.checkout.loading : messages.checkout.emailRetryButton }}</Button>
            </form>
            <div class="flex flex-wrap gap-2">
              <Button as-child variant="outline" class="flex-1"><a href="/">{{ messages.common.backHome }}</a></Button>
              <Button as-child variant="outline" class="flex-1"><a href="/order">{{ messages.errorPage.lookupOrder }}</a></Button>
            </div>
          </template>
          <template v-else-if="order">
            <dl class="grid grid-cols-2 gap-x-6 gap-y-5 text-sm sm:grid-cols-3">
              <div><dt class="text-xs text-muted-foreground">{{ messages.checkout.product }}</dt><dd class="mt-1 font-medium">{{ order.productName }}<span v-if="order.skuName" class="mt-0.5 block text-xs font-normal text-muted-foreground">{{ messages.checkout.sku }}：{{ order.skuName }}</span></dd></div>
              <div><dt class="text-xs text-muted-foreground">{{ messages.checkout.orderAmount }}</dt><dd class="mt-1 font-medium">{{ order.amount }}<CurrencyHint v-if="payableAmount === null" :currency="order.currency" /></dd></div>
              <div v-if="payableAmount !== null"><dt class="text-xs text-muted-foreground">{{ messages.checkout.scanPayment }}</dt><dd class="mt-1 font-medium">{{ formatCnyMinor(payableAmount) }}</dd></div>
              <div><dt class="text-xs text-muted-foreground">{{ messages.checkout.paymentStatusLabel }}</dt><dd class="mt-1 font-medium">{{ paymentStatusLabel(order.paymentStatus) }}</dd></div>
            </dl>
            <div v-if="order.cancelledAt" class="grid justify-items-center gap-4 border-t pt-6 text-center">
              <Alert class="w-full text-left"><AlertTitle>{{ messages.checkout.cancel.cancelledTitle }}</AlertTitle><AlertDescription>{{ messages.checkout.cancel.cancelledDescription }}</AlertDescription></Alert>
              <Button as-child size="lg" class="w-full max-w-72"><a href="/">{{ messages.checkout.cancel.backHome }}</a></Button>
            </div>
            <div v-else-if="order.paymentStatus === 'UNPAID' && order.status === 'PENDING'" class="grid justify-items-center gap-4 border-t pt-6 text-center">
              <template v-if="isManualQrOrder(order)">
                <div v-if="payableAmount !== null && !order.buyerClaimedPaidAt" class="w-full rounded-xl border-2 border-primary/35 px-5 py-4 text-center shadow-sm" aria-live="polite">
                  <p class="mt-1 text-4xl font-bold tracking-tight text-primary sm:text-5xl">{{ formatCnyMinor(payableAmount) }}<CurrencyHint currency="CNY" /></p>
                  <p class="mt-3 text-sm font-medium leading-6 text-foreground">{{ messages.checkout.manualQr.payableNotice }}</p>
                </div>
                <div class="w-full rounded-xl border-2 border-destructive/50 bg-destructive/5 px-5 py-4 text-center" role="alert">
                  <p class="text-sm font-medium text-muted-foreground">{{ messages.checkout.manualQr.shortCodeLabel }}</p>
                  <p class="mt-1 flex items-center justify-center gap-3">
                    <span class="font-mono text-4xl font-bold tracking-[0.2em] text-destructive sm:text-5xl">{{ order.shortCode }}</span>
                    <Button variant="outline" size="sm" @click="copyShortCode">{{ copied ? messages.checkout.manualQr.copied : messages.checkout.manualQr.copy }}</Button>
                  </p>
                  <p v-if="!order.buyerClaimedPaidAt" class="mt-3 text-sm font-semibold leading-6 text-destructive">{{ messages.checkout.manualQr.warning }}</p>
                </div>
                <template v-if="order.buyerClaimedPaidAt">
                  <div class="w-full rounded-xl border-2 border-primary/35 bg-primary/5 px-5 py-6 text-center" role="alert">
                    <p class="text-xl font-bold text-primary">{{ messages.checkout.manualQr.claimedMask }}</p>
                    <p class="mt-2 text-sm leading-6 text-muted-foreground">{{ messages.checkout.manualQr.claimedDescription }}</p>
                  </div>
                </template>
                <template v-else>
                  <p class="font-medium">{{ t(messages.checkout.manualQr.scanWith, { channel: order.paymentChannel === "wxpay" ? messages.checkout.manualQr.wxpay : messages.checkout.manualQr.alipay }) }}</p>
                  <div class="w-full max-w-72"><img v-if="qrImage" :src="qrImage" :alt="messages.checkout.qrCodeLabel" class="w-full rounded-lg border" /><p v-else class="py-16 text-sm text-muted-foreground">{{ messages.checkout.preparingQrCode }}</p></div>
                  <p v-if="notice" class="max-w-md whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{{ notice }}</p>
                </template>
                <OrderProgress v-if="order.buyerClaimedPaidAt" :order="order" />
                <Button v-else size="lg" class="w-full max-w-72" :disabled="claiming" @click="claimPaid">{{ claiming ? messages.checkout.manualQr.claiming : messages.checkout.manualQr.claimPaid }}</Button>
                <p class="text-xs text-muted-foreground">{{ messages.checkout.autoRefreshNotice }}</p>
              </template>
              <template v-else-if="isQrPaymentOrder(order)">
                <div v-if="isPerpayQrPaymentOrder(order) && payableAmount !== null" class="w-full rounded-xl border-2 border-primary/35 px-5 py-4 text-center shadow-sm" aria-live="polite">
                  <p class="mt-1 text-4xl font-bold tracking-tight text-primary sm:text-5xl">{{ formatCnyMinor(payableAmount) }}<CurrencyHint currency="CNY" /></p>
                  <p class="mt-3 text-sm font-medium leading-6 text-foreground">{{ messages.checkout.exactAmountNotice }}</p>
                </div>
                <p class="font-medium">{{ messages.checkout.scanWithAlipay }}</p>
                <div class="w-full max-w-72"><PaymentQrCode v-if="qrCode" :value="qrCode" /><p v-else class="py-16 text-sm text-muted-foreground">{{ messages.checkout.preparingQrCode }}</p></div>
                <p class="text-xs text-muted-foreground">{{ messages.checkout.autoRefreshNotice }}</p>
              </template>
              <p v-else class="text-sm text-muted-foreground">{{ messages.checkout.notQrPayment }}</p>
              <div v-if="canCancel" class="grid w-full max-w-72 justify-items-center gap-2 border-t pt-4">
                <p class="text-xs font-medium text-amber-600 dark:text-amber-400">{{ countdownLabel }}</p>
                <template v-if="confirmingCancel">
                  <p class="text-sm font-medium">{{ messages.checkout.cancel.confirmTitle }}</p>
                  <div class="flex w-full gap-2">
                    <Button variant="destructive" class="flex-1" :disabled="cancelling" @click="cancelOrder">{{ cancelling ? messages.checkout.cancel.cancelling : messages.checkout.cancel.confirm }}</Button>
                    <Button variant="outline" class="flex-1" :disabled="cancelling" @click="confirmingCancel = false">{{ messages.checkout.cancel.keep }}</Button>
                  </div>
                </template>
                <Button v-else variant="outline" class="w-full text-muted-foreground" @click="confirmingCancel = true">{{ messages.checkout.cancel.button }}</Button>
                <p class="text-xs text-muted-foreground">{{ messages.checkout.cancel.hint }}</p>
                <p v-if="cancelError" class="text-xs font-medium text-destructive">{{ cancelError }}</p>
              </div>
            </div>
            <OrderProgress v-else-if="order.paymentStatus === 'PAID'" :order="order" />
            <div v-else class="grid justify-items-center gap-4 border-t pt-6 text-center">
              <Alert class="w-full text-left"><AlertTitle>{{ messages.checkout.closedTitle }}</AlertTitle><AlertDescription>{{ messages.checkout.closedDescription }}</AlertDescription></Alert>
              <Button as-child size="lg" class="w-full max-w-72"><a href="/">{{ messages.common.backHome }}</a></Button>
            </div>
            <p v-if="connectionLost" class="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-center text-sm font-medium text-destructive" role="alert">{{ messages.common.connectionLost }}</p>
          </template>
          <p v-else class="py-16 text-center text-sm text-muted-foreground">{{ messages.checkout.loading }}</p>
        </CardContent>
        <CardFooter v-if="order" class="justify-end gap-3 border-t pt-5">
          <Button v-if="order.paymentStatus === 'UNPAID' && order.status === 'PENDING' && !order.buyerClaimedPaidAt && (isQrPaymentOrder(order) || isManualQrOrder(order))" variant="outline" :disabled="resuming" @click="resumePayment">{{ resuming ? messages.checkout.regenerating : messages.checkout.regenerateQrCode }}</Button>
          <Button as-child><a :href="orderHref">{{ messages.checkout.viewOrder }}</a></Button>
        </CardFooter>
      </Card>
      <div class="mt-4">
        <SupportGroupCard />
      </div>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { toast } from "vue-sonner";

import PaymentQrCode from "@/components/PaymentQrCode.vue";
import OrderProgress from "@/components/storefront/OrderProgress.vue";
import SupportGroupCard from "@/components/storefront/SupportGroupCard.vue";
import { shouldPollOrder } from "@/lib/order-progress";
import PublicNav from "@/components/storefront/PublicNav.vue";
import StorefrontBrand from "@/components/storefront/StorefrontBrand.vue";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { errorCode } from "@/lib/app-error";
import { formatCnyMinor } from "@/lib/money";
import { getLocalOrderGroups, guestOrderQueryEmail } from "@/lib/local-orders";
import CurrencyHint from "@/components/storefront/CurrencyHint.vue";
import { useStorefrontPreferences } from "@/lib/storefront-preferences";
import { runTelefunc, userErrorMessage } from "@/lib/telefunc-client";
import { onCancelOrder, onClaimOrderPaid, onQueryOrder, onResumeOrderPayment, onWaitOrderChange, type PublicOrder } from "@/server/order/public.telefunc";
import { canBuyerCancelOrder, orderAutoCloseRemainingMs } from "@/lib/order-state";
import { startOrderLongPoll } from "@/lib/order-long-poll";
import { usePageContext } from "vike-vue/usePageContext";

const pageContext = usePageContext() as ReturnType<typeof usePageContext> & { user?: { id: string } | null };
const { messages, t } = useStorefrontPreferences();
const rawOrderNo = pageContext.urlParsed.search.orderNo;
const orderNo = (typeof rawOrderNo === "string" ? rawOrderNo : "").trim();
const guestEmail = ref<string | undefined>();
const order = ref<PublicOrder | null>(null);
const qrCode = ref("");
const qrImage = ref("");
const notice = ref("");
const claiming = ref(false);
const copied = ref(false);
const payableAmount = ref<number | null>(null);
const error = ref<string | null>(null);
const resuming = ref(false);
const confirmingCancel = ref(false);
const cancelling = ref(false);
const cancelError = ref<string | null>(null);
const connectionLost = ref(false);
const orderNotFound = ref(false);
const retryEmail = ref("");
const retrying = ref(false);
const nowMs = ref(Date.now());
let countdownTimer: ReturnType<typeof setInterval> | undefined;
const canCancel = computed(() => !!order.value && canBuyerCancelOrder(order.value));
const countdownLabel = computed(() => {
  if (!order.value) return "";
  const remaining = orderAutoCloseRemainingMs(order.value.createdAt, nowMs.value);
  if (remaining <= 0) return messages.value.checkout.cancel.autoClosing;
  const totalSeconds = Math.ceil(remaining / 1000);
  const time = `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
  return t(messages.value.checkout.cancel.autoCloseIn, { time });
});
const orderHref = computed(() => `${pageContext.user ? "/account/order" : "/order"}${orderNo ? `?orderNo=${encodeURIComponent(orderNo)}` : ""}`);
let stopWatch: (() => void) | undefined;

onMounted(() => {
  if (!orderNo) { error.value = messages.value.checkout.errors.missingOrderNumber; return; }
  const localGroupKey = Object.entries(getLocalOrderGroups()).find(([, orders]) => orders.some(item => item.orderNo === orderNo))?.[0];
  guestEmail.value = localGroupKey ? guestOrderQueryEmail(localGroupKey) : undefined;
  document.addEventListener("visibilitychange", onVisibilityChange);
  countdownTimer = setInterval(() => { nowMs.value = Date.now(); }, 1000);
  void loadOrder();
});
onBeforeUnmount(() => { stopPolling(); if (countdownTimer) clearInterval(countdownTimer); document.removeEventListener("visibilitychange", onVisibilityChange); });

function queryInput() { return { orderNo, ...(guestEmail.value ? { email: guestEmail.value } : {}) }; }
async function loadOrder() {
  try {
    const record = await runTelefunc(() => onQueryOrder(queryInput()), { notifyError: false });
    if (!record) { orderNotFound.value = true; error.value = guestEmail.value ? messages.value.checkout.errors.orderNotFound : messages.value.checkout.errors.accountOrderNotFound; return; }
    orderNotFound.value = false;
    order.value = record;
    if (record.paymentStatus === "UNPAID" && (isQrPaymentOrder(record) || isManualQrOrder(record))) {
      try { qrCode.value = sessionStorage.getItem(`payment-qr:${record.orderNo}`) ?? ""; } catch { qrCode.value = ""; }
      try { qrImage.value = sessionStorage.getItem(`payment-qrimg:${record.orderNo}`) ?? ""; } catch { qrImage.value = ""; }
      try { notice.value = sessionStorage.getItem(`payment-notice:${record.orderNo}`) ?? ""; } catch { notice.value = ""; }
      try { const stored = Number(sessionStorage.getItem(`payment-payable:${record.orderNo}`)); payableAmount.value = Number.isSafeInteger(stored) && stored > 0 ? stored : null; } catch { payableAmount.value = null; }
      if (payableAmount.value === null && record.payableAmount !== null) payableAmount.value = record.payableAmount;
      // Already declared paid: never fetch/show a payment QR again.
      if (record.buyerClaimedPaidAt) { qrCode.value = ""; qrImage.value = ""; notice.value = ""; }
      else if (isManualQrOrder(record) ? !qrImage.value : !qrCode.value) await resumePayment();
    }
    if (shouldPollOrder(record)) startPolling();
  } catch (cause) { error.value = userErrorMessage(cause); }
}
function startPolling() {
  stopPolling();
  if (document.visibilityState === "hidden" || !shouldPollOrder(order.value)) return;
  stopWatch = startOrderLongPoll<PublicOrder>({
    getOrder: () => order.value,
    wait: (version) => runTelefunc(() => onWaitOrderChange({ ...queryInput(), version }), { notifyError: false }),
    onOrder: (record) => applyOrder(record),
    onConnectionLost: () => { connectionLost.value = true; },
    onRecovered: () => { connectionLost.value = false; },
  });
}
function onVisibilityChange() {
  if (document.visibilityState === "hidden") { stopPolling(); return; }
  if (shouldPollOrder(order.value)) { void refreshOrder(); startPolling(); }
}
function stopPolling() { stopWatch?.(); stopWatch = undefined; }
function applyOrder(record: PublicOrder) {
  order.value = record;
  if (!shouldPollOrder(record)) { connectionLost.value = false; stopPolling(); }
  if (record.paymentStatus !== "UNPAID" || record.status === "CLOSED") { qrCode.value = ""; qrImage.value = ""; payableAmount.value = null; try { sessionStorage.removeItem(`payment-qr:${record.orderNo}`); sessionStorage.removeItem(`payment-qrimg:${record.orderNo}`); sessionStorage.removeItem(`payment-notice:${record.orderNo}`); sessionStorage.removeItem(`payment-payable:${record.orderNo}`); } catch { /* Session storage is optional. */ } }
}
async function refreshOrder() {
  try {
    const record = await runTelefunc(() => onQueryOrder(queryInput()), { notifyError: false });
    if (record) applyOrder(record);
  } catch { /* Long poll keeps watching. */ }
}
async function retryWithEmail() {
  const email = retryEmail.value.trim();
  if (!email || retrying.value) return;
  retrying.value = true;
  guestEmail.value = email;
  error.value = null;
  try { await loadOrder(); } finally { retrying.value = false; }
}
async function resumePayment() {
  if (!order.value || resuming.value) return;
  resuming.value = true;
  try {
    const payment = await runTelefunc(() => onResumeOrderPayment(queryInput()), { notifyError: false });
    if (payment.payment?.mode === "qr" && (payment.payment.qrCode || payment.payment.qrImage)) { qrCode.value = payment.payment.qrCode ?? ""; qrImage.value = payment.payment.qrImage ?? ""; notice.value = payment.payment.notice ?? ""; payableAmount.value = payment.payment.payableAmount ?? null; try { if (payment.payment.qrCode) sessionStorage.setItem(`payment-qr:${payment.orderNo}`, payment.payment.qrCode); if (payment.payment.qrImage) sessionStorage.setItem(`payment-qrimg:${payment.orderNo}`, payment.payment.qrImage); if (payment.payment.notice) sessionStorage.setItem(`payment-notice:${payment.orderNo}`, payment.payment.notice); if (payment.payment.payableAmount) sessionStorage.setItem(`payment-payable:${payment.orderNo}`, String(payment.payment.payableAmount)); } catch { /* Session storage is optional. */ } return; }
    toast.error(messages.value.checkout.errors.qrCodeFailed);
  } catch (cause) {
    if (errorCode(cause) === "ORDER_CLAIMED_PAID") { toast.info(messages.value.checkout.manualQr.claimedMask); qrCode.value = ""; qrImage.value = ""; void refreshOrder(); }
    else toast.error(userErrorMessage(cause, messages.value.checkout.errors.qrCodeFailed));
  } finally { resuming.value = false; }
}
function paymentStatusLabel(status: PublicOrder["paymentStatus"]) { return { UNPAID: messages.value.checkout.paymentStatus.unpaid, PAID: messages.value.checkout.paymentStatus.paid, FAILED: messages.value.checkout.paymentStatus.failed }[status]; }
function isQrPaymentOrder(record: PublicOrder) { return record.paymentProvider === "PERPAY" || (record.paymentProvider === "ALIPAY" && record.paymentChannel === "face_to_face"); }
function isManualQrOrder(record: PublicOrder) { return record.paymentProvider === "MANUAL_QR"; }
async function copyShortCode() {
  if (!order.value) return;
  try { await navigator.clipboard.writeText(order.value.shortCode); copied.value = true; setTimeout(() => { copied.value = false; }, 2000); } catch { toast.error(messages.value.common.copyFailed); }
}
async function claimPaid() {
  if (!order.value || claiming.value) return;
  claiming.value = true;
  try {
    const result = await runTelefunc(() => onClaimOrderPaid(queryInput()), { notifyError: false });
    order.value = { ...order.value, buyerClaimedPaidAt: result.buyerClaimedPaidAt };
    qrCode.value = ""; qrImage.value = ""; notice.value = "";
    try { sessionStorage.removeItem(`payment-qr:${order.value.orderNo}`); sessionStorage.removeItem(`payment-qrimg:${order.value.orderNo}`); sessionStorage.removeItem(`payment-notice:${order.value.orderNo}`); } catch { /* Session storage is optional. */ }
    startPolling();
  } catch (cause) { toast.error(userErrorMessage(cause, messages.value.checkout.manualQr.claimFailed)); } finally { claiming.value = false; }
}
async function cancelOrder() {
  if (!order.value || cancelling.value) return;
  cancelling.value = true;
  cancelError.value = null;
  try {
    const result = await runTelefunc(() => onCancelOrder(queryInput()), { notifyError: false });
    confirmingCancel.value = false;
    applyOrder({ ...order.value, status: "CLOSED", cancelledAt: result.cancelledAt });
  } catch (cause) { cancelError.value = userErrorMessage(cause, messages.value.checkout.cancel.failed); void refreshOrder(); } finally { cancelling.value = false; }
}
function isPerpayQrPaymentOrder(record: PublicOrder) { return record.paymentProvider === "PERPAY"; }
</script>
