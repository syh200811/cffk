<template>
  <div class="mx-auto grid w-full max-w-2xl gap-4 px-4 py-10">
    <Alert variant="destructive">
      <AlertTitle>{{ heading }}</AlertTitle>
      <AlertDescription>{{ description }}</AlertDescription>
    </Alert>
    <div class="flex flex-wrap gap-3">
      <Button as-child><a href="/">{{ messages.errorPage.backHome }}</a></Button>
      <Button as-child variant="outline"><a href="/order">{{ messages.errorPage.lookupOrder }}</a></Button>
    </div>
    <SupportGroupCard />
  </div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { usePageContext } from "vike-vue/usePageContext";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import SupportGroupCard from "@/components/storefront/SupportGroupCard.vue";
import { useStorefrontPreferences } from "@/lib/storefront-preferences";

type ErrorPageContext = ReturnType<typeof usePageContext> & { is404?: boolean; abortReason?: unknown };

const pageContext = usePageContext() as ErrorPageContext;
const { messages } = useStorefrontPreferences();
const is404 = computed(() => Boolean(pageContext.is404));
const heading = computed(() => (is404.value ? messages.value.errorPage.notFoundTitle : messages.value.errorPage.errorTitle));
const description = computed(() => {
  if (is404.value) return messages.value.errorPage.notFoundDescription;
  const reason = pageContext.abortReason;
  return typeof reason === "string" && reason.trim() ? reason : messages.value.errorPage.errorDescription;
});
</script>
