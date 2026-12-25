<template>
  <nav class="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 backdrop-blur md:hidden" aria-label="后台快捷导航" style="padding-bottom: env(safe-area-inset-bottom)">
    <div class="grid grid-cols-4">
      <a v-for="item in items" :key="item.path" :href="basePath + item.path" class="flex min-h-14 flex-col items-center justify-center gap-0.5 py-1.5 text-xs" :class="isActive(item.path) ? 'font-semibold text-primary' : 'text-muted-foreground'" :aria-current="isActive(item.path) ? 'page' : undefined">
        <component :is="item.icon" class="size-5" />
        <span>{{ item.label }}</span>
      </a>
      <button type="button" class="flex min-h-14 flex-col items-center justify-center gap-0.5 py-1.5 text-xs text-muted-foreground" @click="setOpenMobile(true)">
        <MenuIcon class="size-5" />
        <span>更多</span>
      </button>
    </div>
  </nav>
</template>

<script lang="ts" setup>
import { ClipboardListIcon, LayoutDashboardIcon, MenuIcon, PackageIcon } from "@lucide/vue";
import { useSidebar } from "@/components/ui/sidebar";

const props = defineProps<{ basePath: string; pathname: string }>();
const { setOpenMobile } = useSidebar();

const items = [
  { label: "概览", path: "/dash", icon: LayoutDashboardIcon },
  { label: "订单", path: "/orders", icon: ClipboardListIcon },
  { label: "商品", path: "/catalog/products", icon: PackageIcon },
];

function isActive(path: string) {
  const full = props.basePath + path;
  return props.pathname === full || props.pathname.startsWith(`${full}/`);
}
</script>
