<template>
  <main class="min-h-screen bg-transparent text-white">
    <header class="fixed inset-x-0 top-0 z-50 border-b border-white/10 bg-[#0a0524] text-white shadow-none">
      <div class="mx-auto flex min-h-16 max-w-2xl items-center justify-between gap-2 px-4 sm:px-5">
        <StorefrontBrand />
        <PublicNav />
      </div>
    </header>
    <section class="mx-auto max-w-2xl px-5 pb-10 pt-26">
      <Card>
        <CardHeader>
          <CardTitle>{{ order ? messages.paymentResult.title : messages.paymentResult.confirmingTitle }}</CardTitle>
          <CardDescription>{{ order ? (order.skuName ? `${order.productName} · ${order.skuName}` : order.productName) : messages.paymentResult.descriptionFallback }}</CardDescription>
        </CardHeader>
        <CardContent class="flex flex-col gap-4 text-sm">
          <Alert v-if="message" :variant="error ? 'destructive' : 'default'">
            <AlertTitle>{{ error ? messages.paymentResult.queryFailedTitle : messages.paymentResult.missingInfoTitle }}</AlertTitle>
            <AlertDescription>{{ message }}</AlertDescription>
          </Alert>
          <template v-if="order">
            <div class="flex items-center justify-between gap-4 rounded-md border p-4"><span>{{ messages.paymentResult.orderStatus }}</span><Badge :variant="statusVariant(order.status)">{{ statusLabel(order.status) }}</Badge></div>
            <div class="grid gap-3 border-y py-4"><div class="flex justify-between gap-4"><span class="text-muted-foreground">{{ messages.paymentResult.orderNumber }}</span><span class="font-mono text-xs">{{ order.orderNo }}</span></div><div v-if="order.skuName" class="flex justify-between gap-4"><span class="text-muted-foreground">{{ messages.paymentResult.sku }}</span><span>{{ order.skuName }}</span></div><div class="flex justify-between gap-4"><span class="text-muted-foreground">{{ messages.paymentResult.amount }}</span><span>{{ order.amount }}<CurrencyHint :currency="order.currency" /></span></div><div class="flex justify-between gap-4"><span class="text-muted-foreground">{{ messages.paymentResult.paymentStatusLabel }}</span><span>{{ paymentStatusLabel(order.paymentStatus) }}</span></div><div class="flex justify-between gap-4"><span class="text-muted-foreground">{{ messages.paymentResult.deliveryStatusLabel }}</span><span>{{ deliveryStatusLabel(order.deliveryStatus) }}</span></div></div>
            <template v-if="order.status === 'CLOSED'">
              <Alert><AlertTitle>{{ messages.paymentResult.closedTitle }}</AlertTitle><AlertDescription>{{ messages.paymentResult.closedDescription }}</AlertDescription></Alert>
              <Button as-child class="w-full"><a href="/">{{ messages.common.backHome }}</a></Button>
            </template>
            <OrderProgress v-else-if="order.buyerClaimedPaidAt || order.paymentStatus === 'PAID' || order.deliveries.length" :order="order" />
            <template v-else>
              <p class="text-muted-foreground">{{ messages.paymentResult.pendingDelivery }}</p>
              <p class="rounded-2xl bg-muted/60 px-4 py-3 leading-6 text-muted-foreground">{{ messages.paymentResult.nextStepPending }}</p>
            </template>
            <p class="text-xs text-muted-foreground">{{ messages.guestOrders.retentionNote }}</p>
            <p v-if="connectionLost" class="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-center text-sm font-medium text-destructive" role="alert">{{ messages.common.connectionLost }}</p>
          </template>
        </CardContent>
        <CardFooter class="flex justify-between gap-3">
          <a :href="orderPageHref" class="text-sm font-medium hover:text-muted-foreground">{{ messages.paymentResult.openOrderLookup }}</a>
          <Button v-if="order && shouldPollOrder(order)" variant="outline" size="sm" :disabled="refreshing" @click="refreshOrder">{{ refreshing ? messages.paymentResult.refreshing : messages.paymentResult.refresh }}</Button>
        </CardFooter>
      </Card>
      <div class="mt-4">
        <SupportGroupCard />
      </div>
    </section>
  </main>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { useData } from "vike-vue/useData";
import { usePageContext } from "vike-vue/usePageContext";
import OrderProgress from "@/components/storefront/OrderProgress.vue";
import SupportGroupCard from "@/components/storefront/SupportGroupCard.vue";
import { shouldPollOrder } from "@/lib/order-progress";
import PublicNav from "@/components/storefront/PublicNav.vue";
import StorefrontBrand from "@/components/storefront/StorefrontBrand.vue";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { getLocalOrderGroups, guestOrderQueryEmail } from "@/lib/local-orders";
import CurrencyHint from "@/components/storefront/CurrencyHint.vue";
import { useStorefrontPreferences } from "@/lib/storefront-preferences";
import { runTelefunc, userErrorMessage } from "@/lib/telefunc-client";
import { onQueryOrder, onWaitOrderChange, type PublicOrder } from "@/server/order/public.telefunc";
import { startOrderLongPoll } from "@/lib/order-long-poll";
import type { Data } from "./+data.server";

type PublicUser = { id: string };

const data = useData<Data>();
const { messages } = useStorefrontPreferences();
const pageContext = usePageContext() as ReturnType<typeof usePageContext> & { user?: PublicUser | null };
const order = ref<PublicOrder | null>(null);
const refreshing = ref(false);
const connectionLost = ref(false);
const error = ref<string | null>(null);
const email = ref<string | undefined>();
const orderPageHref = computed(() => data.orderNo ? `/order?orderNo=${encodeURIComponent(data.orderNo)}` : "/order");
const message = computed(() => {
  if (error.value) return error.value;
  if (!data.orderNo) return messages.value.paymentResult.hints.missingOrderNumber;
  if (!order.value && !refreshing.value) return messages.value.paymentResult.hints.confirming;
  return null;
});
let stopWatch: (() => void) | undefined;

onMounted(() => {
  if (!data.orderNo) return;
  if (!pageContext.user) {
    const groups = getLocalOrderGroups();
    const localGroupKey = Object.entries(groups).find(([, orders]) => orders.some((item) => item.orderNo === data.orderNo))?.[0];
    email.value = localGroupKey ? guestOrderQueryEmail(localGroupKey) : undefined;
  }
  document.addEventListener("visibilitychange", onVisibilityChange);
  void refreshOrder();
});
onBeforeUnmount(() => { stopPolling(); document.removeEventListener("visibilitychange", onVisibilityChange); });

async function refreshOrder() {
  if (!data.orderNo || refreshing.value) return;
  refreshing.value = true;
  error.value = null;
  try {
    const result = await runTelefunc(() => onQueryOrder({ orderNo: data.orderNo, ...(email.value ? { email: email.value } : {}) }), { notifyError: false });
    if (!result) {
      error.value = pageContext.user ? messages.value.paymentResult.hints.accountOrderNotFound : messages.value.paymentResult.hints.orderNotFound;
      return;
    }
    order.value = result;
    connectionLost.value = false;
    if (shouldPollOrder(result)) startPolling(); else stopPolling();
  } catch (cause) {
    error.value = userErrorMessage(cause, messages.value.paymentResult.hints.refreshFailed);
  } finally {
    refreshing.value = false;
  }
}

function startPolling() {
  if (stopWatch || document.visibilityState === "hidden" || !shouldPollOrder(order.value)) return;
  stopWatch = startOrderLongPoll<PublicOrder>({
    getOrder: () => order.value,
    wait: (version) => runTelefunc(() => onWaitOrderChange({ orderNo: data.orderNo, ...(email.value ? { email: email.value } : {}), version }), { notifyError: false }),
    onOrder: (record) => { order.value = record; if (!shouldPollOrder(record)) { connectionLost.value = false; stopPolling(); } },
    onConnectionLost: () => { connectionLost.value = true; },
    onRecovered: () => { connectionLost.value = false; },
  });
}
function stopPolling() { stopWatch?.(); stopWatch = undefined; }
function onVisibilityChange() {
  if (document.visibilityState === "hidden") { stopPolling(); return; }
  if (shouldPollOrder(order.value)) { void refreshOrder(); startPolling(); }
}
function statusLabel(status: PublicOrder["status"]) { return { PENDING: messages.value.paymentResult.status.pending, PAID: messages.value.paymentResult.status.paid, DELIVERED: messages.value.paymentResult.status.delivered, CLOSED: messages.value.paymentResult.status.closed, FAILED: messages.value.paymentResult.status.failed }[status]; }
function paymentStatusLabel(status: PublicOrder["paymentStatus"]) { return { UNPAID: messages.value.paymentResult.paymentStatus.unpaid, PAID: messages.value.paymentResult.paymentStatus.paid, FAILED: messages.value.paymentResult.paymentStatus.failed }[status]; }
function deliveryStatusLabel(status: PublicOrder["deliveryStatus"]) { return { NOT_DELIVERED: messages.value.paymentResult.deliveryStatus.notDelivered, DELIVERING: messages.value.paymentResult.deliveryStatus.delivering, DELIVERED: messages.value.paymentResult.deliveryStatus.delivered, FAILED: messages.value.paymentResult.deliveryStatus.failed }[status]; }
function statusVariant(status: PublicOrder["status"]) { return status === "DELIVERED" || status === "PAID" ? "secondary" : status === "FAILED" ? "destructive" : "outline"; }
</script>
