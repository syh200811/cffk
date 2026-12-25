<template>
  <section class="rounded-2xl border border-violet-300/30 bg-gradient-to-br from-[#2a1450]/95 to-[#12082e]/95 p-4 text-white shadow-sm sm:p-5">
    <h2 class="text-base font-semibold tracking-normal">🌶️ 售后群 · 辣椒聊</h2>
    <p class="mt-1 text-sm leading-6 text-white/80">买东西有问题、没收到货，进群喊我，提问带6位订单码</p>
    <p class="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-white/60">
      <span>群号 <span class="font-mono text-sm font-semibold tracking-wider text-white/85">28215603</span></span>
      <button type="button" class="min-h-8 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-xs font-medium text-white transition active:scale-[0.98]" @click="copyGroupNo">{{ copied ? "已复制" : "复制群号" }}</button>
    </p>
    <div class="mt-3 grid grid-cols-3 gap-2 sm:gap-3">
      <a
        href="https://apps.apple.com/cn/app/%E8%BE%A3%E6%A4%92%E8%81%8A/id6756374966"
        target="_blank"
        rel="noopener noreferrer"
        class="flex min-h-11 items-center justify-center rounded-xl bg-white px-2 text-center text-[13px] font-bold text-zinc-900 transition active:scale-[0.98] sm:text-sm"
      >🍎 苹果下载</a>
      <button
        type="button"
        class="flex min-h-11 items-center justify-center rounded-xl bg-green-500 px-2 text-center text-[13px] font-bold text-white transition active:scale-[0.98] sm:text-sm"
        @click="openAndroidStore"
      >🤖 安卓下载</button>
      <button
        type="button"
        class="flex min-h-11 items-center justify-center rounded-xl bg-red-500 px-2 text-center text-[13px] font-bold text-white transition active:scale-[0.98] sm:text-sm"
        @click="qrOpen = true"
      >扫码进群</button>
    </div>

    <Dialog :open="qrOpen" @update:open="qrOpen = $event">
      <DialogContent class="max-w-sm">
        <DialogHeader>
          <DialogTitle>🌶️ 售后群 · 辣椒聊</DialogTitle>
          <DialogDescription>长按识别二维码进群，群号 28215603</DialogDescription>
        </DialogHeader>
        <img
          v-if="qrOpen"
          :src="SUPPORT_QR_URL"
          alt="辣椒聊售后群二维码"
          width="720"
          height="788"
          decoding="async"
          class="w-full rounded-xl border"
        />
        <p class="text-center text-sm text-muted-foreground">没装辣椒聊？先点卡片上的下载按钮装好，再回来扫码。</p>
      </DialogContent>
    </Dialog>
  </section>
</template>

<script lang="ts" setup>
import { ref } from "vue";
import { toast } from "vue-sonner";
import { SUPPORT_QR_URL } from "@/lib/brand-assets";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const qrOpen = ref(false);
const copied = ref(false);

async function copyGroupNo() {
  try {
    await navigator.clipboard.writeText("28215603");
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 2000);
  } catch {
    toast.error("复制失败，请长按手动复制群号 28215603。");
  }
}

// 拉起手机自带应用商城搜索「辣椒聊」；拉不起来（非安卓/商城不支持
// market:// 协议）时 1.2 秒后自动跳浏览器搜索页兜底。不放 APK 直链。
function openAndroidStore() {
  const fallback = "https://www.baidu.com/s?wd=" + encodeURIComponent("辣椒聊 安卓下载");
  const startedAt = Date.now();
  let leftPage = false;
  const onVisibility = () => {
    if (document.hidden) leftPage = true;
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.location.href = "market://search?q=" + encodeURIComponent("辣椒聊");
  window.setTimeout(() => {
    document.removeEventListener("visibilitychange", onVisibility);
    if (!leftPage && !document.hidden && Date.now() - startedAt < 3000) {
      window.location.href = fallback;
    }
  }, 1200);
}
</script>
