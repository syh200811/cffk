<template>
  <div
    v-if="visible"
    class="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 origin-left bg-primary transition-transform duration-300 ease-out"
    :style="{ transform: `scaleX(${progress})` }"
    aria-hidden="true"
  />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { usePageContext } from "vike-vue/usePageContext";
import { refreshLinkPrefetch, startLinkPrefetch, stopLinkPrefetch, warmPageContext, warmVisibleNavLinks } from "@/lib/navigation-prefetch";

const pageContext = usePageContext();
const visible = ref(false);
const progress = ref(0);
let hideTimer: number | undefined;
let trickleTimer: number | undefined;
let rewarmTimer: number | undefined;

function start() {
  window.clearTimeout(hideTimer);
  window.clearInterval(trickleTimer);
  visible.value = true;
  progress.value = 0.35;
  trickleTimer = window.setInterval(() => {
    progress.value = Math.min(0.9, progress.value + (0.9 - progress.value) * 0.25);
  }, 180);
  // Never leave the bar stuck if navigation is aborted.
  hideTimer = window.setTimeout(finish, 4000);
}

function finish() {
  window.clearInterval(trickleTimer);
  window.clearTimeout(hideTimer);
  if (!visible.value) return;
  progress.value = 1;
  hideTimer = window.setTimeout(() => {
    visible.value = false;
    progress.value = 0;
  }, 160);
}

function anchorFromEvent(event: Event): HTMLAnchorElement | null {
  const target = event.target as HTMLElement | null;
  return target?.closest?.("a[href]") ?? null;
}

function isPlainSameOriginNav(anchor: HTMLAnchorElement): boolean {
  if (anchor.target && anchor.target !== "_self") return false;
  if (anchor.hasAttribute("download")) return false;
  const url = new URL(anchor.href, window.location.href);
  return url.origin === window.location.origin && url.pathname !== window.location.pathname;
}

function onPointerDown(event: Event) {
  const anchor = anchorFromEvent(event);
  if (anchor && isPlainSameOriginNav(anchor)) warmPageContext(anchor.href, anchor);
}

function onClick(event: MouseEvent) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  const anchor = anchorFromEvent(event);
  if (anchor && isPlainSameOriginNav(anchor)) start();
}

function scheduleWarm() {
  // New page rendered: register its links for viewport prefetch. The
  // MutationObserver also catches links rendered after data loads.
  window.setTimeout(refreshLinkPrefetch, 50);
}

watch(
  () => pageContext.urlPathname,
  () => {
    finish();
    scheduleWarm();
  },
);

onMounted(() => {
  document.addEventListener("pointerdown", onPointerDown, { passive: true, capture: true });
  document.addEventListener("mouseover", onPointerDown, { passive: true, capture: true });
  document.addEventListener("click", onClick, { capture: true });
  document.addEventListener("focusin", onPointerDown, { capture: true });
  window.addEventListener("popstate", start);
  startLinkPrefetch();
  scheduleWarm();
  // Warmed pageContext entries expire after ~8s; re-warm visible nav links
  // on a short cycle so a tap after reading a page for a while is still
  // instant instead of a cold server round-trip. Cheap: only links whose
  // warm entry expired are refetched, and only while the tab is visible.
  rewarmTimer = window.setInterval(() => {
    if (!document.hidden) warmVisibleNavLinks();
  }, 6_000);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onPointerDown, { capture: true });
  document.removeEventListener("mouseover", onPointerDown, { capture: true });
  document.removeEventListener("click", onClick, { capture: true });
  document.removeEventListener("focusin", onPointerDown, { capture: true });
  window.removeEventListener("popstate", start);
  window.clearInterval(rewarmTimer);
  stopLinkPrefetch();
});
</script>
