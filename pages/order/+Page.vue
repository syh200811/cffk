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
        <h1 class="text-2xl font-semibold">{{ messages.guestOrders.title }}</h1>
        <p class="mt-1 text-sm text-white/70">{{ messages.guestOrders.description }}</p>
        <p class="mt-3 max-w-2xl rounded-2xl border bg-card px-4 py-3 text-sm leading-6 text-muted-foreground shadow-sm">{{ messages.guestOrders.lookup.hint }}</p>
      </div>

      <div class="grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <aside ref="orderSidebar" class="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle class="text-base">{{ messages.guestOrders.lookup.title }}</CardTitle>
              <CardDescription>{{ messages.guestOrders.lookup.description }}</CardDescription>
            </CardHeader>
            <form novalidate @submit.prevent="submitQuery">
              <CardContent>
                <FieldGroup>
                  <VeeField v-slot="{ componentField, errors }" name="orderNo" :validate-on-input="true">
                    <Field :data-invalid="errors.length > 0">
                      <FieldLabel for="order-number">{{ messages.guestOrders.lookup.orderNumber }}</FieldLabel>
                      <Input id="order-number" v-bind="componentField" autocomplete="off" :placeholder="messages.guestOrders.lookup.placeholder" :aria-invalid="errors.length > 0" />
                      <FieldError v-if="errors.length" :errors="errors" />
                    </Field>
                  </VeeField>
                  <VeeField v-slot="{ componentField, errors }" name="email" :validate-on-input="true">
                    <Field :data-invalid="errors.length > 0">
                      <FieldLabel for="order-email">{{ messages.guestOrders.lookup.email }}</FieldLabel>
                      <Input id="order-email" v-bind="componentField" type="text" autocomplete="off" :aria-invalid="errors.length > 0" />
                      <FieldError v-if="errors.length" :errors="errors" />
                    </Field>
                  </VeeField>
                </FieldGroup>
                <Alert v-if="error" class="mt-4" variant="destructive"><AlertTitle>{{ messages.guestOrders.lookup.failed }}</AlertTitle><AlertDescription>{{ error }}</AlertDescription></Alert>
              </CardContent>
              <CardFooter class="pt-5">
                <Button type="submit" class="w-full" :disabled="querySubmitting">
                  <SearchIcon data-icon="inline-start" />{{ querySubmitting ? messages.guestOrders.lookup.loading : messages.guestOrders.lookup.title }}
                </Button>
              </CardFooter>
            </form>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle class="text-base">{{ messages.guestOrders.recovery.title }}</CardTitle>
              <CardDescription>{{ messages.guestOrders.recovery.description }}</CardDescription>
            </CardHeader>
            <VeeForm v-slot="{ isSubmitting: recoverySubmitting }" as="form" novalidate :validation-schema="recoverySchema" @submit="submitRecovery">
              <CardContent>
                <FieldGroup>
                  <VeeField v-slot="{ componentField, errors }" name="recoveryEmail" :validate-on-input="true">
                    <Field :data-invalid="errors.length > 0">
                      <FieldLabel for="recovery-email">{{ messages.guestOrders.recovery.email }}</FieldLabel>
                      <Input id="recovery-email" v-bind="componentField" type="email" autocomplete="email" :disabled="Boolean(recoveryChallengeId)" :aria-invalid="errors.length > 0" />
                      <FieldError v-if="errors.length" :errors="errors" />
                    </Field>
                  </VeeField>
                  <VeeField v-if="recoveryChallengeId" v-slot="{ componentField, errors }" name="recoveryCode" :validate-on-input="true">
                    <Field :data-invalid="errors.length > 0">
                      <FieldLabel for="recovery-code">{{ messages.guestOrders.recovery.code }}</FieldLabel>
                      <Input id="recovery-code" v-bind="componentField" inputmode="numeric" autocomplete="one-time-code" maxlength="6" :aria-invalid="errors.length > 0" />
                      <FieldError v-if="errors.length" :errors="errors" />
                    </Field>
                  </VeeField>
                </FieldGroup>
                <div v-show="!recoveryChallengeId && turnstileSiteKey" ref="turnstileElement" class="mt-4 min-h-16" />
                <p v-if="recoveryTruncated" class="mt-4 text-xs leading-5 text-muted-foreground">{{ messages.guestOrders.recovery.truncatedNote }}</p>
              </CardContent>
              <CardFooter class="gap-2 pt-5">
                <Button v-if="recoveryChallengeId" type="button" variant="outline" :disabled="recoverySubmitting" @click="resetRecovery">{{ messages.guestOrders.recovery.changeEmail }}</Button>
                <Button type="submit" class="flex-1" :disabled="recoverySubmitting || (!recoveryChallengeId && recoveryCooldown > 0)">
                  {{ recoverySubmitting ? messages.guestOrders.recovery.submitting : recoveryChallengeId ? messages.guestOrders.recovery.verify : recoveryCooldown > 0 ? t(messages.guestOrders.recovery.resendAfter, { seconds: recoveryCooldown }) : messages.guestOrders.recovery.sendCode }}
                </Button>
              </CardFooter>
            </VeeForm>
          </Card>
        </aside>

        <section class="min-w-0 lg:min-h-0" aria-live="polite" :style="rightPanelStyle">
          <Card v-if="result" class="h-full w-full overflow-hidden">
            <CardHeader class="border-b">
              <div class="flex items-center justify-between gap-4">
                <div class="inline-flex cursor-pointer items-center text-sm font-medium text-muted-foreground transition-colors hover:text-foreground" role="link" :aria-label="messages.guestOrders.backAriaLabel" tabindex="0" @click="backToGuestList" @keydown.enter="backToGuestList" @keydown.space.prevent="backToGuestList"><ArrowLeftIcon class="size-4" />{{ messages.guestOrders.back }}</div>
                <Badge :variant="statusVariant(result.status)">{{ statusLabel(result.status) }}</Badge>
              </div>
              <CardDescription class="mt-3">{{ messages.guestOrders.detail.title }}</CardDescription>
              <div class="flex min-w-0 items-baseline justify-between gap-4">
                <CardTitle class="min-w-0 truncate text-xl">{{ result.productName }}</CardTitle>
                <p class="shrink-0 break-all text-right font-mono text-xs leading-5 text-muted-foreground">{{ result.orderNo }}</p>
              </div>
              <div v-if="result.skuName" class="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <span>{{ messages.guestOrders.detail.sku }}</span>
                <Badge variant="outline" class="font-normal">{{ result.skuName }}</Badge>
              </div>
            </CardHeader>
            <CardContent class="flex min-h-0 flex-col gap-6 overflow-y-auto pt-6 text-sm">
              <dl class="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
                <div><dt class="text-xs text-muted-foreground">{{ messages.guestOrders.detail.quantity }}</dt><dd class="mt-1 font-medium">{{ result.quantity }}</dd></div>
                <div><dt class="text-xs text-muted-foreground">{{ messages.guestOrders.detail.amount }}</dt><dd class="mt-1 font-medium">{{ result.amount }}<CurrencyHint :currency="result.currency" /></dd></div>
                <div><dt class="text-xs text-muted-foreground">{{ messages.guestOrders.detail.paymentStatus }}</dt><dd class="mt-1 font-medium">{{ paymentStatusLabel(result.paymentStatus) }}</dd></div>
                <div><dt class="text-xs text-muted-foreground">{{ messages.guestOrders.detail.deliveryStatus }}</dt><dd class="mt-1 font-medium">{{ deliveryStatusLabel(result.deliveryStatus) }}</dd></div>
              </dl>
              <p class="text-xs text-muted-foreground">{{ messages.common.orderedAt }}：{{ formatOrderedAt(result.createdAt) }}</p><p v-if="result.contactValue" class="text-xs text-muted-foreground">{{ messages.common.contact }}：{{ result.contactValue }}</p><p v-if="result.buyerNote" class="text-xs text-muted-foreground">{{ messages.common.buyerNote }}：{{ result.buyerNote }}</p>
              <OrderProgress v-if="showProgress" :order="result" />
              <p v-if="connectionLost" class="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-center text-sm font-medium text-destructive" role="alert">{{ messages.common.connectionLost }}</p>

              <div class="flex flex-wrap items-center gap-2 border-t pt-4">
                <span class="text-xs text-muted-foreground">{{ messages.common.orderCode }}</span>
                <span class="font-mono text-lg font-bold tracking-[0.15em]">{{ result.shortCode }}</span>
                <Button size="sm" variant="outline" @click="copyText(result.shortCode, 'code')">{{ copied === 'code' ? messages.common.copied : messages.common.copy }}</Button>
              </div>
              <div v-if="result.deliveries.length && !showProgress" class="min-w-0 border-t pt-6">
                <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <p class="font-medium">{{ messages.guestOrders.detail.deliveryContents }}</p>
                  <Button size="sm" variant="outline" @click="copyText(result.deliveries.join('\n'), 'delivery')">{{ copied === 'delivery' ? messages.common.copied : messages.common.copyDelivery }}</Button>
                </div>
                <pre class="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-md border bg-muted/50 p-4 font-mono text-base leading-7">{{ result.deliveries.join("\n") }}</pre>
              </div>
              <Alert v-else-if="result.paymentStatus === 'PAID' && !showProgress">
                <AlertTitle>{{ messages.guestOrders.detail.awaitingDeliveryTitle }}</AlertTitle>
                <AlertDescription>{{ messages.guestOrders.detail.awaitingDeliveryDescription }}</AlertDescription>
              </Alert>
            </CardContent>
            <CardFooter v-if="result.status === 'CLOSED'" class="flex-col items-stretch gap-3 border-t pt-5 sm:flex-row sm:items-center">
              <Alert class="flex-1 text-left"><AlertTitle>{{ messages.common.closedOrderTitle }}</AlertTitle><AlertDescription>{{ messages.common.closedOrderDescription }}</AlertDescription></Alert>
              <Button as-child class="shrink-0"><a href="/">{{ messages.common.backHome }}</a></Button>
            </CardFooter>
            <CardFooter v-else-if="result.paymentStatus === 'UNPAID' && !result.buyerClaimedPaidAt" class="flex-col items-stretch gap-3 border-t pt-5">
              <p v-if="canCancel" class="text-center text-xs font-medium text-amber-600 dark:text-amber-400">{{ countdownLabel }}</p>
              <template v-if="confirmingCancel">
                <p class="text-center text-sm font-medium">{{ messages.checkout.cancel.confirmTitle }}</p>
                <div class="flex gap-2">
                  <Button variant="destructive" class="flex-1" :disabled="cancelling" @click="cancelOrder">{{ cancelling ? messages.checkout.cancel.cancelling : messages.checkout.cancel.confirm }}</Button>
                  <Button variant="outline" class="flex-1" :disabled="cancelling" @click="confirmingCancel = false">{{ messages.checkout.cancel.keep }}</Button>
                </div>
              </template>
              <div v-else class="flex flex-col gap-2 sm:flex-row">
                <Button v-if="canCancel" variant="outline" class="flex-1 text-muted-foreground" @click="confirmingCancel = true">{{ messages.checkout.cancel.button }}</Button>
                <Button v-if="isFaceToFacePayment" as-child class="flex-1"><a :href="`/checkout?orderNo=${encodeURIComponent(result.orderNo)}`">{{ messages.guestOrders.payment.goToPayment }}</a></Button>
                <Button v-else class="flex-1" :disabled="resumingPayment" @click="resumePayment">{{ resumingPayment ? messages.guestOrders.payment.generating : messages.guestOrders.payment.resume }}</Button>
              </div>
              <p v-if="canCancel" class="text-center text-xs text-muted-foreground">{{ messages.checkout.cancel.hint }}</p>
              <p v-if="cancelError" class="text-center text-xs font-medium text-destructive">{{ cancelError }}</p>
            </CardFooter>
          </Card>

          <Card v-else-if="searchNotFound" class="h-full w-full overflow-hidden">
            <CardContent class="grid min-h-64 place-items-center p-8 text-center">
              <div class="max-w-sm">
                <SearchIcon class="mx-auto size-8 text-muted-foreground" />
                <h2 class="mt-4 font-medium">{{ messages.guestOrders.list.searchEmptyTitle }}</h2>
                <p class="mt-2 text-sm leading-6 text-muted-foreground">{{ messages.guestOrders.list.searchEmptyDescription }}</p>
                <Button v-if="guestGroups.length" type="button" variant="outline" size="sm" class="mt-4" @click="searchNotFound = false">{{ messages.guestOrders.back }}</Button>
              </div>
            </CardContent>
          </Card>
          <Card v-else class="h-full w-full overflow-hidden lg:flex lg:min-h-0 lg:flex-col">
            <CardHeader class="border-b">
              <CardDescription>{{ messages.guestOrders.list.eyebrow }}</CardDescription>
              <CardTitle class="text-xl">{{ messages.guestOrders.list.title }}</CardTitle>
              <p class="text-sm leading-6 text-muted-foreground">{{ messages.guestOrders.list.description }}</p>
            </CardHeader>
            <CardContent v-if="guestGroups.length" class="min-h-0 overflow-hidden p-0 lg:flex-1">
              <OrderList :groups="guestGroups.map(group => ({ key: group.email, title: groupTitle(group.email), orders: group.orders }))" :on-select="(item, email) => openGuestOrder(email, item as LocalOrder)" :on-delete-group="requestClearGuestOrders" />
            </CardContent>
            <CardContent v-else class="grid min-h-64 place-items-center p-8 text-center lg:flex-1">
              <div class="max-w-sm">
                <SearchIcon class="mx-auto size-8 text-muted-foreground" />
                <h2 class="mt-4 font-medium">{{ messages.guestOrders.list.emptyTitle }}</h2>
                <p class="mt-2 text-sm leading-6 text-muted-foreground">{{ messages.guestOrders.list.emptyDescription }}</p>
              </div>
            </CardContent>
            <CardFooter v-if="guestGroups.length" class="justify-end border-t pt-5">
              <Button type="button" variant="outline" size="sm" @click="requestClearGuestOrders()">
                <Trash2Icon data-icon="inline-start" />{{ messages.guestOrders.list.deleteAll }}
              </Button>
            </CardFooter>
          </Card>
        </section>
      </div>
    </section>

    <div class="mx-auto w-full max-w-6xl px-4 pb-12 sm:px-6">
      <SupportGroupCard />
    </div>

    <Dialog :open="clearTarget !== undefined" @update:open="open => { if (!open) clearTarget = undefined; }">
      <DialogContent :close-label="messages.common.close">
        <DialogHeader>
          <DialogTitle>{{ clearTarget ? t(messages.guestOrders.clear.titleOne, { email: groupTitle(clearTarget) }) : messages.guestOrders.clear.titleAll }}</DialogTitle>
          <DialogDescription>{{ clearTarget ? messages.guestOrders.clear.descriptionOne : messages.guestOrders.clear.descriptionAll }}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose as-child><Button type="button" variant="outline">{{ messages.guestOrders.clear.cancel }}</Button></DialogClose>
          <Button type="button" variant="destructive" @click="confirmClearGuestOrders">{{ messages.guestOrders.clear.confirm }}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </main>
</template>

<script lang="ts" setup>
import { toTypedSchema } from "@vee-validate/zod";
import { Field as VeeField, Form as VeeForm, useForm } from "vee-validate";
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import { ArrowLeftIcon, SearchIcon, Trash2Icon } from "@lucide/vue";

import { toast } from "vue-sonner";
import { usePageContext } from "vike-vue/usePageContext";
import { z } from "zod";

import PublicNav from "@/components/storefront/PublicNav.vue";
import OrderList from "@/components/storefront/OrderList.vue";
import StorefrontBrand from "@/components/storefront/StorefrontBrand.vue";
import SupportGroupCard from "@/components/storefront/SupportGroupCard.vue";
import OrderProgress from "@/components/storefront/OrderProgress.vue";
import { startOrderLongPoll } from "@/lib/order-long-poll";
import { shouldPollOrder } from "@/lib/order-progress";
import { canBuyerCancelOrder, orderAutoCloseRemainingMs } from "@/lib/order-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

import { clearAllLocalOrders, deleteLocalOrdersForEmail, getLocalOrderGroups, guestOrderQueryEmail, GUEST_ORDER_GROUP_KEY, replaceLocalOrdersForEmail, type LocalOrder } from "@/lib/local-orders";
import { displayContactValue } from "@/lib/username-account";
import { cacheQrPayment } from "@/lib/payment-utils";
import CurrencyHint from "@/components/storefront/CurrencyHint.vue";
import { useStorefrontPreferences } from "@/lib/storefront-preferences";
import { useTurnstile } from "@/lib/use-turnstile";
import { errorCode } from "@/lib/app-error";
import { runTelefunc, userErrorMessage } from "@/lib/telefunc-client";
import { onCancelOrder, onQueryOrder, onResumeOrderPayment, onWaitOrderChange, type PublicOrder } from "@/server/order/public.telefunc";
import { onSendGuestOrderRecoveryCode, onVerifyGuestOrderRecoveryCode } from "@/server/order/recovery.telefunc";


type GuestGroup = { email: string; orders: LocalOrder[] };
type RecoveryValues = { recoveryEmail: string; recoveryCode?: string };


const { messages, t } = useStorefrontPreferences();
const {
  element: turnstileElement,
  siteKey: turnstileSiteKey,
  token: turnstileToken,
  load: loadTurnstile,
  reset: resetTurnstile,
} = useTurnstile();
const pageContext = usePageContext();
const rawOrderNo = pageContext.urlParsed.search.orderNo;
const requestedOrderNo = (typeof rawOrderNo === "string" ? rawOrderNo : "").trim();
const result = ref<PublicOrder | null>(null);
const error = ref<string | null>(null);
const resumingPayment = ref(false);
const copied = ref<"code" | "delivery" | null>(null);
const searchNotFound = ref(false);
async function copyText(text: string, kind: "code" | "delivery") {
  try {
    await navigator.clipboard.writeText(text);
    copied.value = kind;
    setTimeout(() => { if (copied.value === kind) copied.value = null; }, 2000);
  } catch { toast.error(messages.value.common.copyFailed); }
}
const guestGroups = ref<GuestGroup[]>([]);
const orderSidebar = ref<HTMLElement | null>(null);
const sidebarHeight = ref<number | null>(null);
const isLgViewport = ref(false);
let lgMediaQuery: MediaQueryList | null = null;
function syncLgViewport() { isLgViewport.value = lgMediaQuery?.matches ?? false; }
// Fixed height matching the sidebar only makes sense side-by-side (lg);
// on phones the panel stacks below and must size to its own content.
const rightPanelStyle = computed(() => !isLgViewport.value || sidebarHeight.value === null ? undefined : { minHeight: `${sidebarHeight.value}px`, height: `${sidebarHeight.value}px` });
let sidebarResizeObserver: ResizeObserver | null = null;


const activeQuery = ref<{ orderNo: string; email?: string } | null>(null);
const clearTarget = ref<string | null | undefined>(undefined);
const recoveryChallengeId = ref("");
const recoveryTruncated = ref(false);
const recoveryCooldown = ref(0);
let recoveryCooldownTimer: ReturnType<typeof setInterval> | undefined;

function startRecoveryCooldown() {
  recoveryCooldown.value = 60;
  if (recoveryCooldownTimer) clearInterval(recoveryCooldownTimer);
  recoveryCooldownTimer = setInterval(() => {
    recoveryCooldown.value -= 1;
    if (recoveryCooldown.value <= 0 && recoveryCooldownTimer) {
      clearInterval(recoveryCooldownTimer);
      recoveryCooldownTimer = undefined;
    }
  }, 1000);
}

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

const { handleSubmit, isSubmitting: querySubmitting, setFieldValue } = useForm({
  validationSchema: computed(() => toTypedSchema(z.object({
    orderNo: z.string().trim().min(1, messages.value.guestOrders.validation.orderNumberRequired),
    email: z.string().trim().max(320),
  }))),
  initialValues: { orderNo: "", email: "" },
});

const recoverySchema = computed(() => toTypedSchema(z.object({
  recoveryEmail: z.string().trim().email(messages.value.guestOrders.validation.emailInvalid),
  recoveryCode: recoveryChallengeId.value
    ? z.string().trim().regex(/^\d{6}$/, messages.value.guestOrders.validation.codeInvalid)
    : z.string().optional(),
})));

const submitQuery = handleSubmit(async values => {
  const email = values.email.trim();
  await queryOrder({ orderNo: values.orderNo.trim(), ...(email ? { email } : {}) });
});

function updateSidebarHeight() {
  sidebarHeight.value = orderSidebar.value?.getBoundingClientRect().height ?? null;
}

function backToGuestList() {
  stopPolling();
  confirmingCancel.value = false;
  result.value = null;
  error.value = null;
  searchNotFound.value = false;
}

onMounted(() => {
  countdownTimer = setInterval(() => { nowMs.value = Date.now(); }, 1000);
  document.addEventListener("visibilitychange", onVisibilityChange);
  if (typeof window !== "undefined" && window.matchMedia) {
    lgMediaQuery = window.matchMedia("(min-width: 1024px)");
    syncLgViewport();
    lgMediaQuery.addEventListener("change", syncLgViewport);
  }
  loadGuestGroups();
  void loadTurnstile().catch(() => { toast.error(messages.value.guestOrders.recovery.captchaLoadFailed); });
  nextTick(() => {
    updateSidebarHeight();
    if (orderSidebar.value && typeof ResizeObserver !== "undefined") {
      sidebarResizeObserver = new ResizeObserver(updateSidebarHeight);
      sidebarResizeObserver.observe(orderSidebar.value);
    }
  });

  if (!requestedOrderNo) return;
  const groupKey = findGuestEmail(requestedOrderNo);
  const email = groupKey ? guestOrderQueryEmail(groupKey) : undefined;
  setFieldValue("orderNo", requestedOrderNo);
  if (email) setFieldValue("email", email);
  void queryOrder({ orderNo: requestedOrderNo, ...(email ? { email } : {}) });
});

onUnmounted(() => {
  stopPolling();
  if (countdownTimer) clearInterval(countdownTimer);
  document.removeEventListener("visibilitychange", onVisibilityChange);
  lgMediaQuery?.removeEventListener("change", syncLgViewport);
  sidebarResizeObserver?.disconnect();
  if (recoveryCooldownTimer) clearInterval(recoveryCooldownTimer);
});


function loadGuestGroups() {
  guestGroups.value = Object.entries(getLocalOrderGroups()).map(([email, orders]) => ({ email, orders }));
}


function findGuestEmail(orderNo: string) {
  return guestGroups.value.find(group => group.orders.some(order => order.orderNo === orderNo))?.email;
}

function groupTitle(groupKey: string) {
  if (groupKey === GUEST_ORDER_GROUP_KEY) return messages.value.guestOrders.list.localGroup;
  return displayContactValue(groupKey) ?? groupKey;
}

function openGuestOrder(groupKey: string, item: LocalOrder) {
  const email = guestOrderQueryEmail(groupKey);
  setFieldValue("orderNo", item.orderNo);
  setFieldValue("email", email ?? "");
  void queryOrder({ orderNo: item.orderNo, ...(email ? { email } : {}) });
}


function requestClearGuestOrders(email?: string) {
  clearTarget.value = email ?? null;
}

function confirmClearGuestOrders() {
  const target = clearTarget.value;
  if (target === undefined) return;
  const cleared = target === null ? clearAllLocalOrders() : deleteLocalOrdersForEmail(target);
  if (!cleared) {
    toast.error(messages.value.guestOrders.clear.storageFailed);
    return;
  }
  loadGuestGroups();
  clearTarget.value = undefined;
  toast.success(target === null ? messages.value.guestOrders.clear.deletedAll : messages.value.guestOrders.clear.deletedOne);
}

async function submitRecovery(values: Record<string, unknown>, actions: { resetForm: (state?: { values?: RecoveryValues }) => void }) {
  const email = String(values.recoveryEmail ?? "").trim().toLowerCase();
  recoveryTruncated.value = false;
  if (!recoveryChallengeId.value) {
    if (recoveryCooldown.value > 0) return;
    if (turnstileSiteKey.value && !turnstileToken.value) {
      toast.error(messages.value.guestOrders.recovery.captchaRequired);
      return;
    }
    try {
      const response = await runTelefunc(() => onSendGuestOrderRecoveryCode({ email, turnstileToken: turnstileToken.value }), { notifyError: false });
      resetTurnstile();
      startRecoveryCooldown();
      recoveryChallengeId.value = response.challengeId;
      actions.resetForm({ values: { recoveryEmail: email, recoveryCode: "" } });
      toast.success(messages.value.guestOrders.recovery.codeSent);
    } catch (cause) {
      resetTurnstile();
      if (errorCode(cause) === "OTP_RATE_LIMITED") startRecoveryCooldown();
      toast.error(userErrorMessage(cause, messages.value.guestOrders.recovery.sendFailed));
    }
    return;
  }

  try {
    const response = await runTelefunc(() => onVerifyGuestOrderRecoveryCode({
      challengeId: recoveryChallengeId.value,
      email,
      code: String(values.recoveryCode ?? "").trim(),
    }), { notifyError: false });
    const recoveredOrders: LocalOrder[] = response.orders.map(order => ({
      orderNo: order.orderNo,
      productName: order.productName,
      ...(order.skuName ? { skuName: order.skuName } : {}),
      amount: order.amount,
      createdAt: new Date(order.createdAt).toISOString(),
    }));
    if (!replaceLocalOrdersForEmail(email, recoveredOrders)) {
      toast.error(messages.value.guestOrders.recovery.storageFailed);
      return;
    }
    loadGuestGroups();
    recoveryTruncated.value = response.truncated;
    recoveryChallengeId.value = "";
    actions.resetForm({ values: { recoveryEmail: email, recoveryCode: "" } });
    toast.success(t(messages.value.guestOrders.recovery.recovered, { count: recoveredOrders.length }));
    if (response.truncated) toast.info(messages.value.guestOrders.recovery.truncated);
  } catch (cause) {
    toast.error(userErrorMessage(cause, messages.value.guestOrders.recovery.verifyFailed));
  }
}

function resetRecovery() {
  recoveryChallengeId.value = "";
  recoveryTruncated.value = false;
  resetTurnstile();
}

async function queryOrder(input: { orderNo: string; email?: string }) {
  stopPolling();
  confirmingCancel.value = false;
  cancelError.value = null;
  error.value = null;
  result.value = null;
  searchNotFound.value = false;

  activeQuery.value = input;
  try {
    const record = await runTelefunc(() => onQueryOrder(input), { notifyError: false });
    if (!record) {
      error.value = messages.value.guestOrders.lookup.notFound;
      searchNotFound.value = true;
      return;
    }
    result.value = record;
    if (shouldPollOrder(record)) startPolling();
  } catch (cause) {
    error.value = userErrorMessage(cause);
  }
}

// Same long-poll wiring as checkout: hang one request, apply the change the
// instant it lands, stop on hide/unmount/terminal state.
function startPolling() {
  stopPolling();
  if (document.visibilityState === "hidden" || !shouldPollOrder(result.value) || !activeQuery.value) return;
  const query = activeQuery.value;
  stopWatch = startOrderLongPoll<PublicOrder>({
    getOrder: () => result.value,
    wait: (version) => runTelefunc(() => onWaitOrderChange({ ...query, version }), { notifyError: false }),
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
  if (!activeQuery.value) return;
  try {
    const record = await runTelefunc(() => onQueryOrder(activeQuery.value!), { notifyError: false });
    if (record) applyOrder(record);
  } catch { /* Long poll keeps watching. */ }
}
async function cancelOrder() {
  if (!result.value || cancelling.value || !activeQuery.value) return;
  cancelling.value = true;
  cancelError.value = null;
  try {
    const cancelled = await runTelefunc(() => onCancelOrder({ orderNo: result.value!.orderNo, ...(activeQuery.value!.email ? { email: activeQuery.value!.email } : {}) }), { notifyError: false });
    confirmingCancel.value = false;
    applyOrder({ ...result.value, status: "CLOSED", cancelledAt: cancelled.cancelledAt });
  } catch (cause) { cancelError.value = userErrorMessage(cause, messages.value.checkout.cancel.failed); void refreshOrder(); } finally { cancelling.value = false; }
}


async function resumePayment() {
  if (!result.value || resumingPayment.value || !activeQuery.value) return;
  resumingPayment.value = true;
  try {
    const payment = await runTelefunc(() => onResumeOrderPayment({ orderNo: result.value!.orderNo, ...(activeQuery.value!.email ? { email: activeQuery.value!.email } : {}) }), { notifyError: false });
    if (payment.payment?.mode === "redirect" && payment.payment.url) {
      window.location.assign(payment.payment.url);
      return;
    }
    if (payment.payment?.mode === "qr") {
      cacheQrPayment(payment);
      window.location.assign(`/checkout?orderNo=${encodeURIComponent(payment.orderNo)}`);
      return;
    }
    toast.error(messages.value.guestOrders.payment.generateFailed);
  } catch (cause) {
    if (errorCode(cause) === "ORDER_CLAIMED_PAID") { toast.info(messages.value.checkout.manualQr.claimedMask); void refreshOrder(); }
    else toast.error(userErrorMessage(cause, messages.value.guestOrders.payment.resumeFailed));
  } finally {
    resumingPayment.value = false;
  }
}


function statusLabel(status: PublicOrder["status"]) { return { PENDING: messages.value.guestOrders.status.pending, PAID: messages.value.guestOrders.status.paid, DELIVERED: messages.value.guestOrders.status.delivered, CLOSED: messages.value.guestOrders.status.closed, FAILED: messages.value.guestOrders.status.failed }[status]; }
function paymentStatusLabel(status: PublicOrder["paymentStatus"]) { return { UNPAID: messages.value.guestOrders.paymentStatus.unpaid, PAID: messages.value.guestOrders.paymentStatus.paid, FAILED: messages.value.guestOrders.paymentStatus.failed }[status]; }
function deliveryStatusLabel(status: PublicOrder["deliveryStatus"]) { return { NOT_DELIVERED: messages.value.guestOrders.deliveryStatus.notDelivered, DELIVERING: messages.value.guestOrders.deliveryStatus.delivering, DELIVERED: messages.value.guestOrders.deliveryStatus.delivered, FAILED: messages.value.guestOrders.deliveryStatus.failed }[status]; }
function statusVariant(status: PublicOrder["status"]) { return status === "DELIVERED" || status === "PAID" ? "secondary" : status === "FAILED" ? "destructive" : "outline"; }
</script>
