<template>
  <main class="min-h-screen bg-transparent text-white">
    <header class="fixed inset-x-0 top-0 z-50 border-b border-white/10 bg-[#0a0524] text-white shadow-none">
      <div class="mx-auto flex min-h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <StorefrontBrand />
        <PublicNav />
      </div>
    </header>

    <section class="mx-auto max-w-6xl px-4 pb-12 pt-24 sm:px-6 sm:pb-16 sm:pt-28">
      <div class="mb-6">
        <h1 class="text-2xl font-semibold">{{ messages.accountOrders.title }}</h1>
        <p class="mt-1 text-sm text-muted-foreground">{{ messages.accountOrders.description }}</p>
      </div>

      <div class="grid items-stretch gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <aside class="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle class="text-base">{{ messages.accountOrders.lookup.title }}</CardTitle>
              <CardDescription>{{ messages.accountOrders.lookup.description }}</CardDescription>
            </CardHeader>
            <form novalidate @submit.prevent="submitQuery">
              <CardContent>
                <FieldGroup>
                  <Field>
                    <FieldLabel for="account-order-number">{{ messages.accountOrders.lookup.orderNumber }}</FieldLabel>
                    <Input id="account-order-number" v-model="orderNoInput" autocomplete="off" :placeholder="messages.accountOrders.lookup.placeholder" />
                  </Field>
                </FieldGroup>
                <Alert v-if="loadError" class="mt-4" variant="destructive"><AlertTitle>{{ messages.accountOrders.lookup.failed }}</AlertTitle><AlertDescription>{{ loadError }}</AlertDescription></Alert>
              </CardContent>
              <CardFooter class="pt-5"><Button type="submit" class="w-full" :disabled="loading"><SearchIcon data-icon="inline-start" />{{ loading ? messages.accountOrders.lookup.loading : messages.accountOrders.lookup.title }}</Button></CardFooter>
            </form>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle class="text-base">{{ messages.accountOrders.guestLookup.title }}</CardTitle>
              <CardDescription>{{ messages.accountOrders.guestLookup.description }}</CardDescription>
            </CardHeader>
            <CardContent><Button variant="outline" as-child><a href="/order">{{ messages.accountOrders.guestLookup.action }}</a></Button></CardContent>
          </Card>
        </aside>

        <section class="min-w-0 lg:flex" aria-live="polite">
          <Card v-if="result" class="h-full w-full">
            <CardHeader class="border-b">
              <div class="flex items-center justify-between gap-4"><div class="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground" role="link" tabindex="0" :aria-label="messages.accountOrders.backAriaLabel" @click="backToList" @keydown.enter="backToList" @keydown.space.prevent="backToList"><ArrowLeftIcon class="size-4" />{{ messages.accountOrders.back }}</div><Badge :variant="statusVariant(result.status)">{{ statusLabel(result.status) }}</Badge></div>
              <CardDescription class="mt-3">{{ messages.accountOrders.detail.title }}</CardDescription>
              <div class="flex min-w-0 items-baseline justify-between gap-4"><CardTitle class="min-w-0 truncate text-xl">{{ result.productName }}</CardTitle><p class="shrink-0 break-all text-right font-mono text-xs leading-5 text-muted-foreground">{{ result.orderNo }}</p></div>
              <div v-if="result.skuName" class="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><span>{{ messages.accountOrders.detail.sku }}</span><Badge variant="outline" class="font-normal">{{ result.skuName }}</Badge></div>
            </CardHeader>
            <CardContent class="flex flex-col gap-6 pt-6 text-sm"><dl class="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4"><div><dt class="text-xs text-muted-foreground">{{ messages.accountOrders.detail.quantity }}</dt><dd class="mt-1 font-medium">{{ result.quantity }}</dd></div><div><dt class="text-xs text-muted-foreground">{{ messages.accountOrders.detail.amount }}</dt><dd class="mt-1 font-medium">{{ result.amount }}<CurrencyHint :currency="result.currency" /></dd></div><div><dt class="text-xs text-muted-foreground">{{ messages.accountOrders.detail.paymentStatus }}</dt><dd class="mt-1 font-medium">{{ paymentStatusLabel(result.paymentStatus) }}</dd></div><div><dt class="text-xs text-muted-foreground">{{ messages.accountOrders.detail.deliveryStatus }}</dt><dd class="mt-1 font-medium">{{ deliveryStatusLabel(result.deliveryStatus) }}</dd></div></dl><p class="text-xs text-muted-foreground">{{ messages.common.orderedAt }}：{{ formatOrderedAt(result.createdAt) }}</p><p v-if="result.contactValue" class="text-xs text-muted-foreground">{{ messages.common.contact }}：{{ result.contactValue }}</p><p v-if="result.buyerNote" class="text-xs text-muted-foreground">{{ messages.common.buyerNote }}：{{ result.buyerNote }}</p><OrderProgress v-if="showProgress" :order="result" /><p v-if="connectionLost" class="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-center text-sm font-medium text-destructive" role="alert">{{ messages.common.connectionLost }}</p><div class="flex flex-wrap items-center gap-2 border-t pt-4"><span class="text-xs text-muted-foreground">{{ messages.common.orderCode }}</span><span class="font-mono text-lg font-bold tracking-[0.15em]">{{ result.shortCode }}</span><Button size="sm" variant="outline" @click="copyText(result.shortCode, 'code')">{{ copied === 'code' ? messages.common.copied : messages.common.copy }}</Button></div><div v-if="result.deliveries.length && !showProgress" class="min-w-0 border-t pt-6"><div class="mb-3 flex flex-wrap items-center justify-between gap-3"><p class="font-medium">{{ messages.accountOrders.detail.deliveryContents }}</p><Button size="sm" variant="outline" @click="copyText(result.deliveries.join('\n'), 'delivery')">{{ copied === 'delivery' ? messages.common.copied : messages.common.copyDelivery }}</Button></div><pre class="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-md border bg-muted/50 p-4 font-mono text-base leading-7">{{ result.deliveries.join("\n") }}</pre></div><Alert v-else-if="result.paymentStatus === 'PAID' && !showProgress"><AlertTitle>{{ messages.accountOrders.detail.awaitingDeliveryTitle }}</AlertTitle><AlertDescription>{{ messages.accountOrders.detail.awaitingDeliveryDescription }}</AlertDescription></Alert></CardContent>
            <CardFooter v-if="result.status === 'CLOSED'" class="flex-col items-stretch gap-3 border-t pt-5 sm:flex-row sm:items-center"><Alert class="flex-1 text-left"><AlertTitle>{{ messages.common.closedOrderTitle }}</AlertTitle><AlertDescription>{{ messages.common.closedOrderDescription }}</AlertDescription></Alert><Button as-child class="shrink-0"><a href="/">{{ messages.common.backHome }}</a></Button></CardFooter><CardFooter v-else-if="result.paymentStatus === 'UNPAID' && !result.buyerClaimedPaidAt" class="flex-col items-stretch gap-3 border-t pt-5"><p v-if="canCancel" class="text-center text-xs font-medium text-amber-600 dark:text-amber-400">{{ countdownLabel }}</p><template v-if="confirmingCancel"><p class="text-center text-sm font-medium">{{ messages.checkout.cancel.confirmTitle }}</p><div class="flex gap-2"><Button variant="destructive" class="flex-1" :disabled="cancelling" @click="cancelOrder">{{ cancelling ? messages.checkout.cancel.cancelling : messages.checkout.cancel.confirm }}</Button><Button variant="outline" class="flex-1" :disabled="cancelling" @click="confirmingCancel = false">{{ messages.checkout.cancel.keep }}</Button></div></template><div v-else class="flex flex-col gap-2 sm:flex-row"><Button v-if="canCancel" variant="outline" class="flex-1 text-muted-foreground" @click="confirmingCancel = true">{{ messages.checkout.cancel.button }}</Button><Button v-if="isFaceToFacePayment" as-child class="flex-1"><a :href="`/checkout?orderNo=${encodeURIComponent(result.orderNo)}`">{{ messages.accountOrders.payment.goToPayment }}</a></Button><Button v-else class="flex-1" :disabled="resumingPayment" @click="resumePayment">{{ resumingPayment ? messages.accountOrders.payment.generating : messages.accountOrders.payment.resume }}</Button></div><p v-if="canCancel" class="text-center text-xs text-muted-foreground">{{ messages.checkout.cancel.hint }}</p><p v-if="cancelError" class="text-center text-xs font-medium text-destructive">{{ cancelError }}</p></CardFooter>
          </Card>
          <Card v-else class="h-full w-full lg:flex lg:flex-col"><CardHeader class="border-b"><CardDescription>{{ messages.accountOrders.list.eyebrow }}</CardDescription><CardTitle class="text-xl">{{ messages.accountOrders.list.title }}</CardTitle><p class="text-sm leading-6 text-muted-foreground">{{ messages.accountOrders.list.description }}</p></CardHeader><CardContent v-if="loading" class="p-6 text-sm text-muted-foreground">{{ messages.accountOrders.list.loading }}</CardContent><CardContent v-else-if="loadError" class="p-6"><Alert variant="destructive"><AlertTitle>{{ messages.accountOrders.list.loadFailed }}</AlertTitle><AlertDescription>{{ loadError }}</AlertDescription></Alert><Button class="mt-4" type="button" variant="outline" size="sm" @click="loadOrders">{{ messages.accountOrders.list.reload }}</Button></CardContent><CardContent v-else-if="orders.length" class="min-h-0 flex-1 overflow-hidden p-0"><OrderList :groups="[{ key: 'account', orders }]" :on-select="item => openOrder(item as AccountOrderSummary)" :status-label="statusLabel" :status-variant="statusVariant" /></CardContent><CardContent v-else class="flex flex-1 flex-col items-start gap-4 p-6 text-sm text-muted-foreground"><p>{{ messages.accountOrders.list.empty }}</p><Button as-child size="sm"><a href="/">{{ messages.accountOrders.list.browse }}</a></Button></CardContent><CardFooter v-if="orders.length && truncated" class="border-t pt-4 text-xs text-muted-foreground">{{ t(messages.accountOrders.list.truncated, { limit: 50 }) }}</CardFooter></Card>
        </section>
      </div>
      <div class="mt-6">
        <SupportGroupCard />
      </div>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { ArrowLeftIcon, SearchIcon } from "@lucide/vue";
import { toast } from "vue-sonner";
import { usePageContext } from "vike-vue/usePageContext";

import OrderList from "@/components/storefront/OrderList.vue";
import OrderProgress from "@/components/storefront/OrderProgress.vue";
import SupportGroupCard from "@/components/storefront/SupportGroupCard.vue";
import { errorCode } from "@/lib/app-error";
import { startOrderLongPoll } from "@/lib/order-long-poll";
import { shouldPollOrder } from "@/lib/order-progress";
import { canBuyerCancelOrder, orderAutoCloseRemainingMs } from "@/lib/order-state";
import PublicNav from "@/components/storefront/PublicNav.vue";
import StorefrontBrand from "@/components/storefront/StorefrontBrand.vue";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { runTelefunc, userErrorMessage } from "@/lib/telefunc-client";
import { cacheQrPayment } from "@/lib/payment-utils";
import CurrencyHint from "@/components/storefront/CurrencyHint.vue";
import { useStorefrontPreferences } from "@/lib/storefront-preferences";
import { onCancelOrder, onListAccountOrders, onQueryOrder, onResumeOrderPayment, onWaitOrderChange, type AccountOrderSummary, type PublicOrder } from "@/server/order/public.telefunc";

const { messages, t } = useStorefrontPreferences();
const pageContext = usePageContext();
const rawOrderNo = pageContext.urlParsed.search.orderNo;
const requestedOrderNo = (typeof rawOrderNo === "string" ? rawOrderNo : "").trim();
const orders = ref<AccountOrderSummary[]>([]);
const loading = ref(false);
const loadError = ref<string | null>(null);
const truncated = ref(false);
const result = ref<PublicOrder | null>(null);
const resumingPayment = ref(false);
const copied = ref<"code" | "delivery" | null>(null);
async function copyText(text: string, kind: "code" | "delivery") {
  try {
    await navigator.clipboard.writeText(text);
    copied.value = kind;
    setTimeout(() => { if (copied.value === kind) copied.value = null; }, 2000);
  } catch { toast.error(messages.value.common.copyFailed); }
}

const activeOrderNo = ref("");
const orderNoInput = ref(requestedOrderNo);
const isFaceToFacePayment = computed(() => result.value?.paymentChannel === "face_to_face");
const showProgress = computed(() => Boolean(result.value && result.value.status !== "CLOSED" && result.value.status !== "FAILED" && (result.value.buyerClaimedPaidAt || result.value.paymentStatus === "PAID")));
const connectionLost = ref(false);
const confirmingCancel = ref(false);
const cancelling = ref(false);
const cancelError = ref<string | null>(null);
const nowMs = ref(Date.now());
let countdownTimer: ReturnType<typeof setInterval> | undefined;
let stopWatch: (() => void) | undefined;
const canCancel = computed(() => Boolean(result.value && canBuyerCancelOrder(result.value)));
const countdownLabel = computed(() => {
  if (!result.value) return "";
  const remaining = orderAutoCloseRemainingMs(result.value.createdAt, nowMs.value);
  if (remaining <= 0) return messages.value.checkout.cancel.autoClosing;
  const totalSeconds = Math.ceil(remaining / 1000);
  const time = `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
  return t(messages.value.checkout.cancel.autoCloseIn, { time });
});
function formatOrderedAt(value: Date | string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

function submitQuery() {
  const orderNo = orderNoInput.value.trim();
  if (orderNo) void queryOrder(orderNo);
}

function backToList() {
  stopPolling();
  confirmingCancel.value = false;
  result.value = null;
  loadError.value = null;
}

onMounted(() => {
  countdownTimer = setInterval(() => { nowMs.value = Date.now(); }, 1000);
  document.addEventListener("visibilitychange", onVisibilityChange);
  void loadOrders();
  if (requestedOrderNo) void queryOrder(requestedOrderNo);
});
onUnmounted(() => {
  stopPolling();
  if (countdownTimer) clearInterval(countdownTimer);
  document.removeEventListener("visibilitychange", onVisibilityChange);
});


async function loadOrders() {
  if (loading.value) return;
  loading.value = true;
  loadError.value = null;
  try {
    const response = await runTelefunc(() => onListAccountOrders(), { notifyError: false });
    orders.value = response.orders;
    truncated.value = response.truncated;
  } catch (cause) {
    loadError.value = userErrorMessage(cause);
  } finally {
    loading.value = false;
  }
}
function openOrder(item: AccountOrderSummary) { void queryOrder(item.orderNo); }
async function queryOrder(orderNo: string) {
  stopPolling();
  confirmingCancel.value = false;
  cancelError.value = null;
  result.value = null;

  activeOrderNo.value = orderNo;
  try {
    const record = await runTelefunc(() => onQueryOrder({ orderNo }), { notifyError: false });
    if (!record) { toast.error(messages.value.accountOrders.lookup.notFound); return; }
    result.value = record;
    if (shouldPollOrder(record)) startPolling();
  } catch (cause) { toast.error(userErrorMessage(cause)); }
}

// Same long-poll wiring as checkout: hang one request, apply the change the
// instant it lands, stop on hide/unmount/terminal state.
function startPolling() {
  stopPolling();
  if (document.visibilityState === "hidden" || !shouldPollOrder(result.value) || !activeOrderNo.value) return;
  const orderNo = activeOrderNo.value;
  stopWatch = startOrderLongPoll<PublicOrder>({
    getOrder: () => result.value,
    wait: (version) => runTelefunc(() => onWaitOrderChange({ orderNo, version }), { notifyError: false }),
    onOrder: (record) => applyOrder(record),
    onConnectionLost: () => { connectionLost.value = true; },
    onRecovered: () => { connectionLost.value = false; },
  });
}
function stopPolling() { stopWatch?.(); stopWatch = undefined; }
function onVisibilityChange() {
  if (document.visibilityState === "hidden") { stopPolling(); return; }
  if (shouldPollOrder(result.value)) { void refreshOrder(); startPolling(); }
}
function applyOrder(record: PublicOrder) {
  result.value = record;
  if (!shouldPollOrder(record)) { connectionLost.value = false; stopPolling(); }
}
async function refreshOrder() {
  if (!activeOrderNo.value) return;
  try {
    const record = await runTelefunc(() => onQueryOrder({ orderNo: activeOrderNo.value }), { notifyError: false });
    if (record) applyOrder(record);
  } catch { /* Long poll keeps watching. */ }
}
async function cancelOrder() {
  if (!result.value || cancelling.value || !activeOrderNo.value) return;
  cancelling.value = true;
  cancelError.value = null;
  try {
    const cancelled = await runTelefunc(() => onCancelOrder({ orderNo: activeOrderNo.value }), { notifyError: false });
    confirmingCancel.value = false;
    applyOrder({ ...result.value, status: "CLOSED", cancelledAt: cancelled.cancelledAt });
  } catch (cause) { cancelError.value = userErrorMessage(cause, messages.value.checkout.cancel.failed); void refreshOrder(); } finally { cancelling.value = false; }
}

async function resumePayment() {
  if (!result.value || resumingPayment.value || !activeOrderNo.value) return;
  resumingPayment.value = true;
  try {
    const payment = await runTelefunc(() => onResumeOrderPayment({ orderNo: activeOrderNo.value }), { notifyError: false });
    if (payment.payment?.mode === "redirect" && payment.payment.url) { window.location.assign(payment.payment.url); return; }
    if (payment.payment?.mode === "qr") { cacheQrPayment(payment); window.location.assign(`/checkout?orderNo=${encodeURIComponent(payment.orderNo)}`); return; }
    toast.error(messages.value.accountOrders.payment.generateFailed);
  } catch (cause) {
    if (errorCode(cause) === "ORDER_CLAIMED_PAID") { toast.info(messages.value.checkout.manualQr.claimedMask); void refreshOrder(); }
    else toast.error(userErrorMessage(cause, messages.value.accountOrders.payment.resumeFailed));
  } finally { resumingPayment.value = false; }
}
function statusLabel(status: string) { return ({ PENDING: messages.value.accountOrders.status.pending, PAID: messages.value.accountOrders.status.paid, DELIVERED: messages.value.accountOrders.status.delivered, CLOSED: messages.value.accountOrders.status.closed, FAILED: messages.value.accountOrders.status.failed } as Record<string, string>)[status] ?? status; }
function paymentStatusLabel(status: PublicOrder["paymentStatus"]) { return { UNPAID: messages.value.accountOrders.paymentStatus.unpaid, PAID: messages.value.accountOrders.paymentStatus.paid, FAILED: messages.value.accountOrders.paymentStatus.failed }[status]; }
function deliveryStatusLabel(status: PublicOrder["deliveryStatus"]) { return { NOT_DELIVERED: messages.value.accountOrders.deliveryStatus.notDelivered, DELIVERING: messages.value.accountOrders.deliveryStatus.delivering, DELIVERED: messages.value.accountOrders.deliveryStatus.delivered, FAILED: messages.value.accountOrders.deliveryStatus.failed }[status]; }
function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" { return status === "DELIVERED" || status === "PAID" ? "secondary" : status === "FAILED" ? "destructive" : "outline"; }
</script>
