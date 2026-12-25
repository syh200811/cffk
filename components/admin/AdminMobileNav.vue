<template>
  <nav class="fixed inset-x-0 bottom-0 z-40 border-t bg-background md:hidden" aria-label="后台快捷导航" style="padding-bottom: env(safe-area-inset-bottom)">
    <div class="grid grid-cols-4">
      <a v-for="item in items" :key="item.path" :href="basePath + item.path" class="flex min-h-14 flex-col items-center justify-center gap-0.5 py-1.5 text-xs" :class="isActive(item) ? 'font-semibold text-primary' : 'text-muted-foreground'" :aria-current="isActive(item) ? 'page' : undefined">
        <component :is="item.icon" class="size-5" />
        <span>{{ item.label }}</span>
      </a>
    </div>
  </nav>
</template>

<script lang="ts" setup>
import { ClipboardListIcon, HomeIcon, PackageIcon, SettingsIcon } from "@lucide/vue";

const props = defineProps<{ basePath: string; pathname: string }>();

const items = [
  { label: "首页", path: "/dash", icon: HomeIcon, match: ["/dash"] },
  { label: "订单", path: "/orders", icon: ClipboardListIcon, match: ["/orders"] },
  { label: "商品", path: "/catalog/products", icon: PackageIcon, match: ["/catalog/products"] },
  { label: "设置", path: "/system/settings", icon: SettingsIcon, match: ["/system"] },
];

function isActive(item: (typeof items)[number]) {
  return item.match.some((path) => {
    const full = props.basePath + path;
    return props.pathname === full || props.pathname.startsWith(`${full}/`);
  });
}
</script>
