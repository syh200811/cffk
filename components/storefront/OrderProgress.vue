<template>
  <div class="w-full rounded-xl border-2 border-primary/35 px-5 py-4 text-left" aria-live="polite">
    <ol class="grid grid-cols-4 gap-1 text-center">
      <li v-for="(label, index) in stepLabels" :key="label" class="grid justify-items-center gap-1.5">
        <span
          class="flex size-7 items-center justify-center rounded-full border-2 text-xs font-bold"
          :class="index < step || step === 3 ? 'border-primary bg-primary text-primary-foreground' : index === step ? 'border-primary text-primary' : 'border-muted-foreground/40 text-muted-foreground'"
        >{{ index < step || step === 3 ? "✓" : index + 1 }}</span>
        <span class="text-[11px] leading-4" :class="index === step ? 'font-semibold text-foreground' : 'text-muted-foreground'">{{ label }}</span>
      </li>
    </ol>
    <p class="mt-4 text-center text-lg font-bold">{{ headline }}</p>
    <p class="mt-1 text-center text-sm leading-6 text-muted-foreground">{{ description }}</p>
    <template v-if="order.deliveries.length">
      <p class="mt-4 font-medium">{{ messages.orderProgress.deliveryContents }}</p>
      <pre class="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-lg border-2 border-primary/35 bg-muted/50 p-4 font-mono text-base leading-7">{{ order.deliveries.join("\n") }}</pre>
      <Button size="lg" class="mt-3 w-full" @click="copyDelivery">{{ copied ? messages.orderProgress.copied : messages.orderProgress.copyDelivery }}</Button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";

import { Button } from "@/components/ui/button";
import { orderProgressStep, type OrderProgressInput } from "@/lib/order-progress";
import { useStorefrontPreferences } from "@/lib/storefront-preferences";

const props = defineProps<{ order: OrderProgressInput & { deliveries: readonly string[] } }>();
const { messages } = useStorefrontPreferences();
const copied = ref(false);
const step = computed(() => orderProgressStep(props.order));
const stepLabels = computed(() => {
  const s = messages.value.orderProgress.steps;
  return [s.submitted, s.confirmed, s.shipping, s.delivered];
});
const headline = computed(() => {
  const p = messages.value.orderProgress;
  return step.value === 3 ? p.deliveredTitle : step.value === 2 ? p.shippingTitle : p.waitingConfirmTitle;
});
const description = computed(() => {
  const p = messages.value.orderProgress;
  return step.value === 3 ? p.deliveredDescription : step.value === 2 ? p.shippingDescription : p.waitingConfirmDescription;
});

async function copyDelivery() {
  try {
    await navigator.clipboard.writeText(props.order.deliveries.join("\n"));
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 2000);
  } catch { /* Clipboard may be unavailable; the contents stay visible. */ }
}
</script>
