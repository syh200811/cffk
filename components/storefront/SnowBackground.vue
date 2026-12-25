<template>
  <div class="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#07031f]" aria-hidden="true">
    <div
      ref="bgLayer"
      class="snow-cat-bg absolute -inset-y-[8%] inset-x-0"
      :style="{ backgroundImage: `url(${BG_SNOW_CAT_URL})` }"
    />
    <div class="absolute inset-0 bg-gradient-to-b from-[#07031f]/25 via-[#12073a]/[0.08] to-[#07031f]/35" />
  </div>
  <!-- Snow sits above the background image but below page content (z-10 in +Layout),
       so flakes only show in the gaps around cards, never over body text. -->
  <canvas ref="snowCanvas" class="pointer-events-none fixed inset-0 z-[1]" aria-hidden="true" />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { BG_SNOW_CAT_URL } from "@/lib/brand-assets";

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
let parallaxEnabled = false;
let lastFrame = 0;
let sprite: HTMLCanvasElement | null = null;

const FRAME_MS = 1000 / 30; // snow at 30fps: visually identical, half the GPU/CPU

function applyParallax() {
  parallaxRaf = 0;
  if (!bgLayer.value || reducedMotion || !parallaxEnabled) return;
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

function flakeCount() {
  const base = window.innerWidth < 640 ? 40 : 70;
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean; effectiveType?: string } };
  const lowEnd = (navigator.hardwareConcurrency || 8) <= 4 || (nav.deviceMemory !== undefined && nav.deviceMemory <= 2);
  const constrained = nav.connection?.saveData || nav.connection?.effectiveType === "2g" || nav.connection?.effectiveType === "slow-2g";
  if (constrained) return Math.round(base / 4);
  return lowEnd ? Math.round(base / 2) : base;
}

function canvasDpr() {
  // Full-screen canvas at dpr 1.5 is 2.25x the pixels; snow is soft sprites,
  // so phones look identical at 1.25 and scroll compositing gets cheaper.
  return Math.min(window.devicePixelRatio || 1, window.innerWidth < 640 ? 1.25 : 1.5);
}

function makeSprite() {
  // Pre-render one soft flake; drawImage is far cheaper than arc+fill per flake.
  const size = 16;
  sprite = document.createElement("canvas");
  sprite.width = size;
  sprite.height = size;
  const ctx = sprite.getContext("2d");
  if (!ctx) return;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.6, "rgba(255,255,255,0.85)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
}

function resizeCanvas() {
  const canvas = snowCanvas.value;
  if (!canvas) return;
  const dpr = canvasDpr();
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
  canvas.style.width = `${window.innerWidth}px`;
  canvas.style.height = `${window.innerHeight}px`;
  flakes = Array.from({ length: flakeCount() }, () => ({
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
  raf = requestAnimationFrame(drawSnow);
  if (time - lastFrame < FRAME_MS) return;
  const steps = Math.min((time - lastFrame) / (1000 / 60), 3); // keep fall speed frame-rate independent
  lastFrame = time;
  const canvas = snowCanvas.value;
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx || !sprite) return;
  const dpr = canvasDpr();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  for (const flake of flakes) {
    flake.y += flake.speed * steps;
    if (flake.y > window.innerHeight + 6) {
      flake.y = -6;
      flake.x = Math.random() * window.innerWidth;
    }
    const x = flake.x + Math.sin(time / 1600 + flake.phase) * flake.sway * 0.35;
    const size = flake.r * 4;
    ctx.globalAlpha = flake.alpha;
    ctx.drawImage(sprite, x - size / 2, flake.y - size / 2, size, size);
  }
  ctx.globalAlpha = 1;
}

function startSnow() {
  if (running || reducedMotion || document.hidden) return;
  running = true;
  lastFrame = 0;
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

let resizeTimer = 0;
function onResize() {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(resizeCanvas, 150);
}

onMounted(() => {
  reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reducedMotion) return;
  makeSprite();
  resizeCanvas();
  startSnow();
  // Parallax only on desktop pointers; on phones the scroll-linked transform
  // of a full-screen layer is the main source of scroll jank, so the
  // background stays static there and only the snow moves.
  parallaxEnabled = window.matchMedia("(pointer: fine)").matches && window.innerWidth >= 640;
  if (parallaxEnabled) {
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("mousemove", onMouseMove, { passive: true });
    applyParallax();
  }
  window.addEventListener("resize", onResize, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);
});

onBeforeUnmount(() => {
  stopSnow();
  cancelAnimationFrame(parallaxRaf);
  window.clearTimeout(resizeTimer);
  document.removeEventListener("scroll", onScroll, { capture: true });
  window.removeEventListener("resize", onResize);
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
@media (min-width: 640px) and (pointer: fine) {
  .snow-cat-bg {
    background-size: cover;
    will-change: transform;
  }
}
@media (min-width: 640px) {
  .snow-cat-bg {
    background-size: cover;
  }
}
</style>
