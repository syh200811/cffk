import { defaultStorefrontLocale, isStorefrontLocale, type StorefrontLocale } from "./locale";

type SeoText = {
  siteName: string;
  description: string;
};

// Kept separate from the UI dictionaries so `+title`/`+description` never pull
// the full message tables into admin-only page chunks.
const seoText: Record<StorefrontLocale, SeoText> = {
  "zh-CN": { siteName: "活着的小窝", description: "慢慢逛，猫在窝里等你。下单跳转微信支付宝付款，付完自动处理发货。" },
  "zh-TW": { siteName: "活著的小窩", description: "慢慢逛，貓在窩裡等你。下單掃碼付款，備註填訂單碼，確認到帳自動發貨。" },
  "en-US": { siteName: "活着的小窝", description: "A cozy little store. Order, scan to pay with your order code in the remark, and delivery is automatic once payment is confirmed." },
};

export function seoTextFor(locale: string | null | undefined): SeoText {
  return seoText[isStorefrontLocale(locale) ? locale : defaultStorefrontLocale];
}
