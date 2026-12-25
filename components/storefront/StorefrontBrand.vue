<template>
  <a href="/" class="flex min-w-0 items-center gap-2 font-semibold" :aria-label="messages.nav.home">
    <img :src="brandLogoUrl" :alt="`${siteName} Logo`" width="36" height="36" decoding="async" class="size-9 shrink-0 rounded-xl object-cover shadow-sm ring-1 ring-black/5" />
    <span class="whitespace-nowrap text-[15px] sm:text-base">{{ siteName }}</span>
  </a>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { usePageContext } from "vike-vue/usePageContext";

import { LOGO_CAT_URL as logoUrl } from "@/lib/brand-assets";
import { useStorefrontPreferences } from "@/lib/storefront-preferences";

type Site = { name?: string | null; logo?: string | null };
type PageContext = ReturnType<typeof usePageContext> & { site?: Site | null };

const pageContext = usePageContext() as PageContext;
const { messages } = useStorefrontPreferences();
const siteName = computed(() => pageContext.site?.name?.trim() || "活着的小窝");
const brandLogoUrl = computed(() => pageContext.site?.logo || logoUrl);
</script>
