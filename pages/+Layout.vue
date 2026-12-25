<template>
  <NavigationFeedback />
  <SnowBackground v-if="isStorefront" />
  <div :class="isStorefront ? 'relative z-10' : undefined">
    <slot />
  </div>
  <Toaster rich-colors position="top-right" :offset="16" />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { Toaster } from "vue-sonner";
import { usePageContext } from "vike-vue/usePageContext";
import SnowBackground from "@/components/storefront/SnowBackground.vue";
import NavigationFeedback from "@/components/NavigationFeedback.vue";
import "vue-sonner/style.css";
import "./tailwind.css";

const pageContext = usePageContext();
const isStorefront = computed(() => {
  if (pageContext.routeParams?.adminPath) return false;
  const path = pageContext.urlPathname;
  return path === "/" || ["/product/", "/order", "/checkout", "/payment-result", "/account"].some((prefix) => path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`));
});
</script>
