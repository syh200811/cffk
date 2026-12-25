<template>
  <main class="flex min-h-screen flex-col bg-transparent text-white pb-[calc(4.25rem+env(safe-area-inset-bottom))] sm:pb-0">
    <header class="sticky top-0 z-50 border-b border-white/10 bg-[#0a0524] text-white shadow-none">
      <div class="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2 sm:gap-4 sm:px-5">
        <a href="/" class="flex min-w-0 items-center gap-2.5" @click="onBrandClick">
          <img :src="brandLogoUrl" :alt="`${site.name} Logo`" width="56" height="56" decoding="async" class="size-12 shrink-0 rounded-full object-cover shadow-sm ring-1 ring-black/5 sm:size-14" />
          <span class="min-w-0">
            <span class="block truncate text-base font-semibold leading-tight sm:text-lg">{{ site.name }}</span>
            <span class="block max-w-[11rem] truncate text-xs leading-5 text-white/70 sm:max-w-md sm:text-[13px]">{{ localizedSubtitle || messages.storefront.heroTagline }}</span>
          </span>
        </a>
        <div class="flex shrink-0 items-center gap-2">
          <PublicNav />
        </div>
      </div>
    </header>

    <div class="mx-auto w-full max-w-6xl flex-1 px-3 pt-3 sm:px-5 sm:pt-5">
      <div v-if="localizedNotice" class="mb-3 flex items-center gap-2 overflow-hidden rounded-xl border border-violet-200/70 bg-violet-100/70 px-3 py-2.5 text-sm text-violet-950 dark:border-violet-900 dark:bg-violet-950/50 dark:text-violet-100" :aria-label="localizedNotice">
        <MegaphoneIcon class="size-4 shrink-0 text-violet-600 dark:text-violet-300" />
        <div class="min-w-0 flex-1 overflow-hidden">
          <div class="notice-marquee-track flex w-max leading-6">
            <span class="whitespace-nowrap pr-12">{{ localizedNotice }}</span>
            <span class="whitespace-nowrap pr-12" aria-hidden="true">{{ localizedNotice }}</span>
          </div>
        </div>
      </div>

      <section class="rounded-2xl border border-white/50 bg-card/[0.96] text-card-foreground p-3 shadow-sm sm:p-5">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div class="flex items-baseline gap-2">
            <h1 class="text-base font-semibold tracking-normal sm:text-lg">{{ messages.storefront.products }}</h1>
            <p class="text-[13px] text-muted-foreground">{{ t(messages.storefront.categoryProductCount, { count: visibleProducts.length }) }}</p>
          </div>
          <div class="relative sm:w-72">
            <SearchIcon class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input v-model="query" class="h-11 pl-9 text-base md:text-sm" :placeholder="messages.storefront.searchProducts" :aria-label="messages.storefront.searchProducts" />
          </div>
        </div>

        <div class="-mx-3 mt-3 flex gap-2.5 overflow-x-auto px-3 pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:px-0" :aria-label="messages.storefront.categories">
          <button
            type="button"
            class="relative h-[68px] w-36 shrink-0 cursor-pointer overflow-hidden rounded-xl px-3.5 py-3 text-left transition sm:w-44"
            :class="selectedCategory === null ? 'bg-gradient-to-br from-violet-600 via-purple-600 to-fuchsia-500 text-white shadow-md shadow-violet-600/25' : 'bg-muted/70 text-foreground hover:bg-muted'"
            :aria-pressed="selectedCategory === null"
            @click="selectCategory(null)"
          >
            <CheckIcon v-if="selectedCategory === null" class="pointer-events-none absolute -bottom-4 -right-2 size-16 rotate-6 opacity-25" :stroke-width="3" />
            <span class="relative block truncate text-sm font-semibold leading-5">{{ messages.storefront.allProducts }}</span>
            <span class="relative mt-0.5 block text-xs leading-5" :class="selectedCategory === null ? 'text-white/85' : 'text-muted-foreground'">{{ t(messages.storefront.categoryProductCount, { count: data.products.length }) }}</span>
          </button>

          <template v-for="category in topCategories" :key="category.id">
            <DropdownMenu v-if="childrenOf(category).length">
              <DropdownMenuTrigger as-child>
                <button
                  type="button"
                  class="relative h-[68px] w-36 shrink-0 cursor-pointer overflow-hidden rounded-xl px-3.5 py-3 text-left transition sm:w-44"
                  :class="isCategoryActive(category) ? 'bg-gradient-to-br from-violet-600 via-purple-600 to-fuchsia-500 text-white shadow-md shadow-violet-600/25' : 'bg-muted/70 text-foreground hover:bg-muted'"
                  :aria-pressed="isCategoryActive(category)"
                >
                  <CheckIcon v-if="isCategoryActive(category)" class="pointer-events-none absolute -bottom-4 -right-2 size-16 rotate-6 opacity-25" :stroke-width="3" />
                  <span class="relative flex items-center gap-1 text-sm font-semibold leading-5">
                    <span class="truncate">{{ selectedChildLabel(category) }}</span>
                    <ChevronDownIcon class="size-4 shrink-0 opacity-70" />
                  </span>
                  <span class="relative mt-0.5 block text-xs leading-5" :class="isCategoryActive(category) ? 'text-white/85' : 'text-muted-foreground'">{{ t(messages.storefront.categoryProductCount, { count: categoryProductCount(category) }) }}</span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" class="w-56">
                <DropdownMenuLabel>{{ categoryLabel(category) }}</DropdownMenuLabel>
                <DropdownMenuItem class="min-h-10 cursor-pointer" @select="selectCategory(category.id)">
                  {{ messages.storefront.all }}
                  <span class="ml-auto text-xs text-muted-foreground">{{ t(messages.storefront.categoryProductCount, { count: categoryProductCount(category) }) }}</span>
                  <CheckIcon v-if="selectedCategory === category.id" class="ml-1" />
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem v-for="child in childrenOf(category)" :key="child.id" class="min-h-10 cursor-pointer" @select="selectCategory(child.id)">
                  {{ categoryLabel(child) }}
                  <span class="ml-auto text-xs text-muted-foreground">{{ t(messages.storefront.categoryProductCount, { count: categoryProductCount(child) }) }}</span>
                  <CheckIcon v-if="selectedCategory === child.id" class="ml-1" />
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <button
              v-else
              type="button"
              class="relative h-[68px] w-36 shrink-0 cursor-pointer overflow-hidden rounded-xl px-3.5 py-3 text-left transition sm:w-44"
              :class="selectedCategory === category.id ? 'bg-gradient-to-br from-violet-600 via-purple-600 to-fuchsia-500 text-white shadow-md shadow-violet-600/25' : 'bg-muted/70 text-foreground hover:bg-muted'"
              :aria-pressed="selectedCategory === category.id"
              @click="selectCategory(category.id)"
            >
              <CheckIcon v-if="selectedCategory === category.id" class="pointer-events-none absolute -bottom-4 -right-2 size-16 rotate-6 opacity-25" :stroke-width="3" />
              <span class="relative block truncate text-sm font-semibold leading-5">{{ categoryLabel(category) }}</span>
              <span class="relative mt-0.5 block text-xs leading-5" :class="selectedCategory === category.id ? 'text-white/85' : 'text-muted-foreground'">{{ t(messages.storefront.categoryProductCount, { count: categoryProductCount(category) }) }}</span>
            </button>
          </template>
        </div>

        <div v-if="visibleProducts.length" class="mt-3 grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          <article
            v-for="product in visibleProducts"
            :key="product.id"
            class="group overflow-hidden rounded-xl border bg-background shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition duration-200 hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-md dark:hover:border-violet-800"
            :class="product.availableStock === 0 ? 'opacity-60 saturate-50' : ''"
          >
            <a :href="`/product/${product.slug}`" class="flex h-full min-h-[136px] flex-col p-3">
              <img v-if="product.coverImage" :src="product.coverImage" :alt="productName(product)" width="40" height="40" loading="lazy" decoding="async" class="size-10 shrink-0 rounded-lg object-cover ring-1 ring-black/5" />
              <span v-else class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-fuchsia-500 text-base font-bold text-white shadow-sm" aria-hidden="true">{{ productInitial(product) }}</span>
              <span class="mt-2 min-w-0">
                <span class="line-clamp-2 text-sm font-semibold leading-snug tracking-normal">{{ productName(product) }}</span>
                <span v-if="productMeta(product)" class="mt-0.5 block truncate text-xs leading-5 text-muted-foreground">{{ productMeta(product) }}</span>
              </span>
              <div class="mt-auto flex items-end justify-between gap-2 pt-2.5">
                <span class="flex min-w-0 flex-wrap items-baseline gap-x-1.5 tabular-nums">
                  <span class="text-lg font-bold leading-none text-violet-700 dark:text-violet-300">{{ product.price }}<CurrencyHint /></span>
                  <span v-if="hasOriginalPrice(product)" class="text-xs text-muted-foreground line-through">{{ product.originalPrice }}</span>
                </span>
                <span class="shrink-0 rounded-full px-2 py-0.5 text-xs font-medium leading-5" :class="stockCapsuleClass(product)">{{ stockLabel(product) }}</span>
              </div>
            </a>
          </article>
        </div>

        <div v-else class="mt-3 rounded-xl border border-dashed bg-background px-6 py-10 text-center">
          <PackageOpenIcon class="mx-auto size-8 text-muted-foreground" />
          <template v-if="query.trim()">
            <h2 class="mt-3 text-base font-semibold">{{ messages.storefront.searchNoResults }}</h2>
            <p class="mt-1.5 text-sm text-muted-foreground">{{ messages.storefront.searchNoResultsDescription }}</p>
            <Button type="button" variant="outline" size="sm" class="mt-4 min-h-10" @click="clearSearch">{{ messages.storefront.clearSearch }}</Button>
          </template>
          <template v-else>
            <h2 class="mt-3 text-base font-semibold">{{ messages.storefront.noProducts }}</h2>
            <p class="mt-1.5 text-sm text-muted-foreground">{{ messages.storefront.noProductsDescription }}</p>
          </template>
        </div>
      </section>

      <section class="mt-3 rounded-2xl border border-white/50 bg-card/[0.96] [content-visibility:auto] [contain-intrinsic-size:auto_420px] text-card-foreground p-4 shadow-sm sm:mt-4 sm:p-6">
        <h2 class="text-base font-semibold tracking-normal sm:text-lg">{{ messages.storefront.guideTitle }}</h2>
        <p class="mt-0.5 text-sm text-muted-foreground">{{ messages.storefront.guideSubtitle }}</p>
        <ol class="mt-3 grid gap-2.5 sm:grid-cols-3 sm:gap-3">
          <li v-for="(step, index) in guideSteps" :key="step.title" class="rounded-xl bg-muted/50 p-3.5">
            <span class="flex size-7 items-center justify-center rounded-full bg-violet-600 text-[13px] font-semibold text-white">{{ index + 1 }}</span>
            <h3 class="mt-2 text-sm font-semibold">{{ step.title }}</h3>
            <p class="mt-1 text-sm leading-6 text-muted-foreground">{{ step.text }}</p>
          </li>
        </ol>
      </section>

      <section class="mb-4 mt-3 rounded-2xl border border-white/50 bg-card/[0.96] [content-visibility:auto] [contain-intrinsic-size:auto_520px] text-card-foreground p-4 shadow-sm sm:mb-6 sm:mt-4 sm:p-6">
        <h2 class="text-base font-semibold tracking-normal sm:text-lg">{{ messages.storefront.faqTitle }}</h2>
        <p class="mt-0.5 text-sm text-muted-foreground">{{ messages.storefront.faqSubtitle }}</p>
        <div class="mt-2 divide-y sm:mt-3 sm:grid sm:grid-cols-2 sm:gap-3 sm:divide-y-0">
          <details v-for="(item, index) in faqItems" ref="faqDetails" :key="item.question" :open="index === 0" class="group py-1 sm:rounded-xl sm:bg-muted/50 sm:p-4">
            <summary class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-1 text-sm font-semibold leading-snug [&::-webkit-details-marker]:hidden">
              <span>{{ item.question }}</span>
              <ChevronDownIcon class="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 sm:hidden" />
            </summary>
            <p class="pb-2.5 text-sm leading-6 text-muted-foreground sm:pb-0 sm:pt-1">{{ item.answer }}</p>
          </details>
        </div>
      </section>

      <div class="mb-4 sm:mb-6">
        <SupportGroupCard />
      </div>
    </div>

    <StorefrontFooter />

    <nav class="fixed inset-x-0 bottom-0 z-50 border-t bg-background pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_8px_rgb(0_0_0/0.06)] sm:hidden" :aria-label="messages.nav.main">
      <div class="grid grid-cols-3">
        <a href="/" aria-current="page" class="flex min-h-14 flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-semibold text-violet-700 dark:text-violet-300">
          <HomeIcon class="size-5" />
          {{ messages.nav.home }}
        </a>
        <a href="/order" class="flex min-h-14 flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-medium text-foreground/75">
          <ClipboardListIcon class="size-5" />
          {{ messages.nav.orderLookup }}
        </a>
        <a v-if="isSignedIn" href="/account/order" class="flex min-h-14 flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-medium text-foreground/75">
          <UserRoundIcon class="size-5" />
          {{ messages.nav.myOrders }}
        </a>
        <a v-else href="/login" class="flex min-h-14 flex-col items-center justify-center gap-0.5 py-1.5 text-xs font-medium text-foreground/75">
          <UserRoundIcon class="size-5" />
          {{ messages.nav.signIn }}
        </a>
      </div>
    </nav>

    <Dialog :open="noticePopupOpen" @update:open="closeNoticePopup">
      <DialogContent class="max-w-lg">
        <DialogHeader>
          <DialogTitle>{{ messages.storefront.noticeTitle }}</DialogTitle>
        </DialogHeader>
        <p class="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{{ localizedNotice }}</p>
        <DialogFooter>
          <DialogClose as-child><Button type="button" class="min-h-11 w-full">{{ messages.common.close }}</Button></DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </main>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, watch } from "vue";
import { CheckIcon, ChevronDownIcon, ClipboardListIcon, HomeIcon, MegaphoneIcon, PackageOpenIcon, SearchIcon, UserRoundIcon } from "@lucide/vue";
import { LOGO_CAT_URL as logoUrl } from "@/lib/brand-assets";
import { useData } from "vike-vue/useData";
import { usePageContext } from "vike-vue/usePageContext";
import PublicNav from "@/components/storefront/PublicNav.vue";
import StorefrontFooter from "@/components/storefront/StorefrontFooter.vue";
import SupportGroupCard from "@/components/storefront/SupportGroupCard.vue";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { Data } from "./+data.server";
import CurrencyHint from "@/components/storefront/CurrencyHint.vue";
import { useStorefrontPreferences } from "@/lib/storefront-preferences";
import { pickLocalizedOptionalText, pickLocalizedText, type LocalizedNullableText } from "@/lib/i18n/localized-text";
import { readCookieValue } from "@/lib/i18n/locale";
import { noticeVersion } from "@/lib/notice-version";
import { hasShownNoticePopupThisLoad, markNoticePopupShownThisLoad } from "@/lib/notice-popup-session";
import { buildStorefrontCategoryUrl, categoryScopeIds, resolveStorefrontCategoryId } from "@/lib/category-hierarchy";

type Product = Data["products"][number];
type Category = Data["categories"][number];
type Site = {
  name: string;
  subtitle: LocalizedNullableText;
  logo: string | null;
  notice: LocalizedNullableText;
  noticePopupMode: "off" | "once" | "always";

  footerText: LocalizedNullableText;
};

const data = useData<Data>();
const pageContext = usePageContext() as unknown as { site: Site; user?: unknown; urlParsed?: { search?: Record<string, string | undefined> } };
const site = pageContext.site;
const isSignedIn = Boolean(pageContext.user);
const { messages, t, locale } = useStorefrontPreferences();
const selectedCategory = ref<number | null>(resolveStorefrontCategoryId(data.categories, pageContext.urlParsed?.search?.category));
watch(() => pageContext.urlParsed?.search?.category, (slug) => {
  selectedCategory.value = resolveStorefrontCategoryId(data.categories, slug);
});
function selectCategory(nextId: number | null) {
  selectedCategory.value = nextId;
  if (typeof window === "undefined") return;
  window.history.replaceState(window.history.state, "", buildStorefrontCategoryUrl(data.categories, nextId));
}
function clearSearch() {
  query.value = "";
  selectCategory(null);
}
function onBrandClick() {
  query.value = "";
  selectedCategory.value = resolveStorefrontCategoryId(data.categories, undefined);
}
const topCategories = computed(() => data.categories.filter((item) => item.parentId === null));
function childrenOf(category: Category) { return data.categories.filter((item) => item.parentId === category.id); }
function isCategoryActive(category: Category) { return selectedCategory.value === category.id || childrenOf(category).some((item) => item.id === selectedCategory.value); }
function selectedChildLabel(category: Category) {
  const child = data.categories.find((item) => item.parentId === category.id && item.id === selectedCategory.value);
  return child ? `${categoryLabel(category)} · ${categoryLabel(child)}` : categoryLabel(category);
}
function categoryProductCount(category: Category) {
  const scope = new Set(categoryScopeIds(data.categories, category.id));
  return data.products.filter((product) => product.categoryId !== null && scope.has(product.categoryId)).length;
}
const categoryScope = computed<Set<number> | null>(() => (selectedCategory.value === null ? null : new Set(categoryScopeIds(data.categories, selectedCategory.value))));
const query = ref("");
const localizedNotice = computed(() => (site.notice ? pickLocalizedText(site.notice, locale.value) : ""));
const localizedSubtitle = computed(() => (site.subtitle ? pickLocalizedText(site.subtitle, locale.value) : ""));
const noticePopupMode = site.noticePopupMode;
const noticeCookieName = "storefront-notice-seen";
const noticePopupOpen = ref(false);
const faqDetails = ref<HTMLDetailsElement[]>([]);

function writeNoticeSeen() {
  const text = localizedNotice.value.trim();
  if (!text || typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${noticeCookieName}=${noticeVersion(text)}; path=/; max-age=31536000; samesite=lax${secure}`;
}
function closeNoticePopup(open: boolean) {
  noticePopupOpen.value = open;
  if (!open && noticePopupMode === "once") writeNoticeSeen();
}
onMounted(() => {
  if (window.innerWidth >= 640) faqDetails.value.forEach((item) => { item.open = true; });
  const initialSlug = new URLSearchParams(window.location.search).get("category") ?? pageContext.urlParsed?.search?.category;
  selectedCategory.value = resolveStorefrontCategoryId(data.categories, initialSlug);
  const text = localizedNotice.value.trim();
  if (noticePopupMode === "off" || !text) return;
  if (noticePopupMode === "always") {
    if (hasShownNoticePopupThisLoad()) return;
    markNoticePopupShownThisLoad();
    noticePopupOpen.value = true;
    return;
  }
  if (readCookieValue(document.cookie, noticeCookieName) !== noticeVersion(text)) noticePopupOpen.value = true;
});
const brandLogoUrl = computed(() => site.logo || logoUrl);
const guideSteps = computed(() => [
  { title: messages.value.storefront.step1Title, text: messages.value.storefront.step1Text },
  { title: messages.value.storefront.step2Title, text: messages.value.storefront.step2Text },
  { title: messages.value.storefront.step3Title, text: messages.value.storefront.step3Text },
]);
const faqItems = computed(() => [
  { question: messages.value.storefront.faq1Question, answer: messages.value.storefront.faq1Answer },
  { question: messages.value.storefront.faq2Question, answer: messages.value.storefront.faq2Answer },
  { question: messages.value.storefront.faq3Question, answer: messages.value.storefront.faq3Answer },
  { question: messages.value.storefront.faq4Question, answer: messages.value.storefront.faq4Answer },
]);
function productName(product: Product) { return pickLocalizedText(product.name, locale.value); }
function productSubtitle(product: Product) { return product.subtitle ? pickLocalizedOptionalText(product.subtitle, locale.value) : null; }
function productCategoryName(product: Product) { return product.categoryName ? pickLocalizedOptionalText(product.categoryName, locale.value) : null; }
function categoryLabel(category: Category) { return pickLocalizedText(category.name, locale.value); }
function productInitial(product: Product) { return [...productName(product).trim()][0]?.toUpperCase() ?? "·"; }
function productMeta(product: Product) {
  const parts = [productSubtitle(product) || productCategoryName(product)];
  if (product.soldCount !== null) parts.push(t(messages.value.storefront.soldCount, { count: product.soldCount }));
  return parts.filter(Boolean).join(" · ");
}
const visibleProducts = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  return data.products.filter((product) =>
    (categoryScope.value === null || (product.categoryId !== null && categoryScope.value.has(product.categoryId)))
    && (!keyword || productName(product).toLowerCase().includes(keyword) || (productSubtitle(product) ?? "").toLowerCase().includes(keyword)),
  );
});

const STOCK_LOW_THRESHOLD = 5;
function stockLabel(product: Product) {
  if (product.availableStock === null) return messages.value.storefront.stockAvailable;
  if (product.availableStock === 0) return messages.value.storefront.outOfStock;
  return product.availableStock <= STOCK_LOW_THRESHOLD
    ? t(messages.value.storefront.stockLow, { count: product.availableStock })
    : t(messages.value.storefront.stockCount, { count: product.availableStock });
}
function stockCapsuleClass(product: Product) {
  if (product.availableStock === 0) return "bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-300";
  if (product.availableStock !== null && product.availableStock <= STOCK_LOW_THRESHOLD) return "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300";
  return "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300";
}
function hasOriginalPrice(product: Product) {
  return product.originalPrice !== null && product.originalPriceMinor !== null && product.originalPriceMinor > product.priceMinor;
}
</script>

<style scoped>
.notice-marquee-track {
  animation: notice-marquee 14s linear infinite;
  will-change: transform;
}
@keyframes notice-marquee {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(-50%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .notice-marquee-track {
    animation: none;
  }
}
</style>
