<template>
  <div class="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#07031f]" aria-hidden="true">
    <div
      ref="bgLayer"
      class="snow-cat-bg absolute -inset-y-[8%] inset-x-0 will-change-transform"
      :style="{ backgroundImage: `url(${BG_SNOW_CAT_DATA_URI})` }"
    />
    <div class="absolute inset-0 bg-gradient-to-b from-[#07031f]/25 via-[#12073a]/[0.08] to-[#07031f]/35" />
  </div>
  <!-- Snow sits above the background image but below page content (z-10 in +Layout),
       so flakes only show in the gaps around cards, never over body text. -->
  <canvas ref="snowCanvas" class="pointer-events-none fixed inset-0 z-[1]" aria-hidden="true" />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { BG_SNOW_CAT_DATA_URI } from "@/lib/bg-snow-cat";

const bgLayer = ref<HTMLElement | null>(null);
const snowCanvas = ref<HTMLCanvasElement | null>(null);

type Flake = { x: number; y: number; r: number; speed: number; sway: number; phase: number; alpha: number };

let raf = 0;
let parallaxRaf = 0;
let flakes: Flake[] = [];
let mouseX = 0;
let mouseY = 0;
let scrollOffset = 0;
let running = false;
let reducedMotion = false;

function applyParallax() {
  parallaxRaf = 0;
  if (!bgLayer.value || reducedMotion) return;
  const y = Math.min(scrollOffset * 0.08, 140);
  bgLayer.value.style.transform = `translate3d(${mouseX}px, ${-y + mouseY}px, 0) scale(1.08)`;
}

function queueParallax() {
  if (!parallaxRaf) parallaxRaf = requestAnimationFrame(applyParallax);
}

function onScroll(event: Event) {
  const target = event.target as Document | HTMLElement;
  scrollOffset = target === document ? window.scrollY : (target as HTMLElement).scrollTop || window.scrollY;
  queueParallax();
}

function onMouseMove(event: MouseEvent) {
  mouseX = (event.clientX / window.innerWidth - 0.5) * -10;
  mouseY = (event.clientY / window.innerHeight - 0.5) * -6;
  queueParallax();
}

function resizeCanvas() {
  const canvas = snowCanvas.value;
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
  canvas.style.width = `${window.innerWidth}px`;
  canvas.style.height = `${window.innerHeight}px`;
  const count = window.innerWidth < 640 ? 70 : 110;
  flakes = Array.from({ length: count }, () => ({
    x: Math.random() * window.innerWidth,
    y: Math.random() * window.innerHeight,
    r: 1 + Math.random() * 2.4,
    speed: 0.35 + Math.random() * 0.9,
    sway: 12 + Math.random() * 26,
    phase: Math.random() * Math.PI * 2,
    alpha: 0.45 + Math.random() * 0.55,
  }));
}

function drawSnow(time: number) {
  if (!running) return;
  const canvas = snowCanvas.value;
  const ctx = canvas?.getContext("2d");
  if (canvas && ctx) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    ctx.fillStyle = "#ffffff";
    for (const flake of flakes) {
      flake.y += flake.speed;
      if (flake.y > window.innerHeight + 6) {
        flake.y = -6;
        flake.x = Math.random() * window.innerWidth;
      }
      const x = flake.x + Math.sin(time / 1600 + flake.phase) * flake.sway * 0.35;
      ctx.globalAlpha = flake.alpha;
      ctx.beginPath();
      ctx.arc(x, flake.y, flake.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  raf = requestAnimationFrame(drawSnow);
}

function startSnow() {
  if (running || reducedMotion || document.hidden) return;
  running = true;
  raf = requestAnimationFrame(drawSnow);
}

function stopSnow() {
  running = false;
  cancelAnimationFrame(raf);
}

function onVisibility() {
  if (document.hidden) stopSnow();
  else startSnow();
}

onMounted(() => {
  reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reducedMotion) return;
  resizeCanvas();
  startSnow();
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", resizeCanvas);
  document.addEventListener("visibilitychange", onVisibility);
  if (window.matchMedia("(pointer: fine)").matches) {
    window.addEventListener("mousemove", onMouseMove, { passive: true });
  }
  applyParallax();
});

onBeforeUnmount(() => {
  stopSnow();
  cancelAnimationFrame(parallaxRaf);
  document.removeEventListener("scroll", onScroll, { capture: true });
  window.removeEventListener("resize", resizeCanvas);
  document.removeEventListener("visibilitychange", onVisibility);
  window.removeEventListener("mousemove", onMouseMove);
});
</script>

<style scoped>
/* Portrait artwork (720x1520): on phones size by height so the cat and
   Christmas tree are not cropped away by cover; anchor low (82%) so they
   sit in the lower half / gaps of the first screen. Desktop uses cover. */
.snow-cat-bg {
  background-size: auto 102%;
  background-position: center 82%;
  background-repeat: no-repeat;
}
@media (min-width: 640px) {
  .snow-cat-bg {
    background-size: cover;
  }
}
</style>
