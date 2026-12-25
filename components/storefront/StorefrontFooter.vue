<template>
  <footer class="border-t border-white/10 bg-[#0a0524]/95 text-white">
    <div class="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 text-sm text-white/70 sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div class="flex items-center gap-3">
        <img :src="brandLogoUrl" :alt="`${siteName} Logo`" width="40" height="40" loading="lazy" decoding="async" class="size-10 shrink-0 rounded-2xl object-cover shadow-sm ring-1 ring-black/5" />
        <div class="min-w-0">
          <p class="font-medium text-white">{{ siteName }}</p>
          <p class="whitespace-pre-wrap text-[15px] leading-6">{{ footerText }}</p>
        </div>
      </div>
      <nav class="flex flex-wrap items-center gap-x-1 gap-y-1" :aria-label="messages.nav.main">
        <a href="/" class="flex min-h-10 items-center rounded-md px-2.5 font-medium text-white/80 hover:text-white hover:underline">{{ messages.nav.home }}</a>
        <a href="/order" class="flex min-h-10 items-center rounded-md px-2.5 font-medium text-white/80 hover:text-white hover:underline">{{ messages.nav.orderLookup }}</a>
        <a href="/login" class="flex min-h-10 items-center rounded-md px-2.5 font-medium text-white/80 hover:text-white hover:underline">{{ messages.nav.signIn }}</a>
      </nav>
      <DropdownMenu v-if="supportContacts.length > 1">
        <DropdownMenuTrigger as-child>
          <Button type="button" variant="outline" size="sm">
            <HeadphonesIcon data-icon="inline-start" />
            {{ messages.storefront.contactSupport }}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="min-w-44">
          <DropdownMenuItem v-for="contact in supportContacts" :key="`${contact.label}-${contact.href}`" as-child>
            <a :href="contact.href" target="_blank" rel="noopener noreferrer">{{ contact.label }}</a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <a v-else-if="supportContacts[0]" :href="supportContacts[0].href" class="hover:text-foreground hover:underline" target="_blank" rel="noopener noreferrer">
        {{ supportContacts[0].label }}
      </a>
    </div>
  </footer>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { HeadphonesIcon } from "@lucide/vue";
import { usePageContext } from "vike-vue/usePageContext";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useStorefrontPreferences } from "@/lib/storefront-preferences";
import { pickLocalizedText, type LocalizedText } from "@/lib/i18n/localized-text";
import { LOGO_CAT_URL as logoUrl } from "@/lib/brand-assets";

type Site = {
  name?: string;
  logo?: string | null;
  supportContact: LocalizedText;
  footerText: LocalizedText;
};

type SupportContact = {
  label: string;
  href: string;
};

const pageContext = usePageContext() as unknown as { site: Site };
const site = pageContext.site;
const { messages, locale } = useStorefrontPreferences();
const siteName = computed(() => site.name?.trim() || "活着的小窝");
const brandLogoUrl = computed(() => site.logo || logoUrl);
const footerText = computed(() => pickLocalizedText(site.footerText, locale.value).trim() || messages.value.storefront.footerTagline);
const supportContacts = computed<SupportContact[]>(() => pickLocalizedText(site.supportContact, locale.value)
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean)
  .map((line) => {
    const separatorIndex = line.indexOf("|");
    const label = separatorIndex >= 0 ? line.slice(0, separatorIndex).trim() : line;
    const address = separatorIndex >= 0 ? line.slice(separatorIndex + 1).trim() : line;
    if (!label || !address) return null;
    return { label, href: address.includes(":") ? address : `mailto:${address}` };
  })
  .filter((contact): contact is SupportContact => contact !== null));
</script>
