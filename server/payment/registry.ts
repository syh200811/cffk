import { createProviderAdapter } from "./providers";
import type { PaymentAdapter } from "./types";
import { validateJsonFormValues, type JsonFormFieldDefinition, type JsonFormValues } from "@/lib/json-form-values";
import type { CurrencyCode } from "@/lib/money";
import {
  parseAlipayConfig,
  parseBepusdtConfig,
  parseEpayConfig,
  parseHashpayConfig,
  parseManualQrConfig,
  parsePerpayConfig,
  parseStripeConfig,
  type PaymentProviderConfig,
} from "@/lib/config-schemas";

export type PaymentProviderKind = "ALIPAY" | "EPAY" | "BEPUSDT" | "STRIPE" | "HASHPAY" | "PERPAY" | "MANUAL_QR";
export type PaymentChannel = "web" | "wap" | "face_to_face" | "alipay" | "wxpay" | "qqpay";


export type ProviderDefinition = {
  provider: PaymentProviderKind;
  title: string;
  schemaVersion: 1;
  fields: JsonFormFieldDefinition[];
  defaults: JsonFormValues;
  parseConfig: (json: string) => PaymentProviderConfig;
  getChannels: (config: PaymentProviderConfig) => PaymentChannel[];
  createAdapter: (config: Record<string, unknown>) => PaymentAdapter;

  /** `config` means the provider settles in the currency configured in its own settings. */
  supportedCurrencies: readonly CurrencyCode[] | "config";

  callbackResponse: "text" | "json";
};

const common = {
  notifyUrl: { key: "notifyUrl", label: "回调地址", type: "url" as const, required: true },
  returnUrl: { key: "returnUrl", label: "返回地址", type: "url" as const, required: true },
};

export const paymentProviderDefinitions: Record<PaymentProviderKind, ProviderDefinition> = {
  ALIPAY: {
    provider: "ALIPAY",
    title: "支付宝",
    schemaVersion: 1,
    fields: [
      { key: "modes", label: "支付模式", type: "multi_select", required: true, min: 1, options: [{ label: "网页/H5", value: "web" }, { label: "当面付", value: "face_to_face" }] },
      { key: "baseUrl", label: "网关地址", type: "url", required: true },
      { key: "appId", label: "应用 ID", type: "text", required: true },
      { key: "sellerId", label: "商户 PID / seller_id", type: "text", required: true },
      { key: "privateKey", label: "应用私钥", type: "textarea", required: true, secret: true },
      { key: "alipayPublicKey", label: "支付宝公钥", type: "textarea", required: true, secret: true },
      common.notifyUrl,
      common.returnUrl,
    ],
    defaults: { schemaVersion: 1, modes: ["web"], baseUrl: "https://openapi.alipay.com", appId: "", sellerId: "", notifyUrl: "", returnUrl: "" },
    parseConfig: parseAlipayConfig,
    getChannels: (config) => {
      if (config.schemaVersion !== 1 || !("modes" in config)) return [];
      return config.modes.map((mode) => mode === "web" ? "web" : "face_to_face");
    },
    createAdapter: (config) => createProviderAdapter("ALIPAY", config),
    supportedCurrencies: ["CNY"],

    callbackResponse: "text",
  },
  EPAY: {
    provider: "EPAY",
    title: "易支付",
    schemaVersion: 1,
    fields: [
      { key: "baseUrl", label: "网关地址", type: "url", required: true, description: "V1（MD5）请求 {网关}/submit.php；V2（RSA）请求 {网关}/api/pay/create。" },
      { key: "pid", label: "商户 PID", type: "text", required: true },
      { key: "signType", label: "接口版本", type: "select", required: true, options: [{ label: "V1（MD5，旧接口）", value: "MD5" }, { label: "V2（RSA-SHA256，推荐）", value: "RSA" }] },
      { key: "key", label: "商户密钥（MD5）", type: "password", required: true, secret: true, visibleWhen: { key: "signType", in: ["MD5"] } },
      { key: "merchantPrivateKey", label: "商户私钥（RSA）", type: "textarea", required: true, secret: true, visibleWhen: { key: "signType", in: ["RSA"] }, description: "商户后台生成的商户私钥，支持 PKCS#8 与 PKCS#1 PEM 或裸 Base64，勿填商户公钥，也勿填带密码的加密私钥。" },
      { key: "platformPublicKey", label: "平台公钥（RSA）", type: "textarea", required: true, visibleWhen: { key: "signType", in: ["RSA"] }, description: "易支付平台公钥（非商户自己的公钥），支持 SPKI 与 PKCS#1 PEM 或裸 Base64，用于校验平台响应与异步通知。" },
      { key: "epayChannels", label: "支付子渠道", type: "multi_select", required: true, min: 1, options: [{ label: "支付宝", value: "alipay" }, { label: "微信", value: "wxpay" }, { label: "QQ 钱包", value: "qqpay" }] },
      common.notifyUrl,
      common.returnUrl,
    ],
    defaults: { schemaVersion: 1, baseUrl: "", pid: "", signType: "MD5", epayChannels: ["alipay", "wxpay"], notifyUrl: "", returnUrl: "" },
    parseConfig: parseEpayConfig,
    getChannels: (config) => "epayChannels" in config ? config.epayChannels : [],
    createAdapter: (config) => createProviderAdapter("EPAY", config),
    supportedCurrencies: ["CNY"],
    callbackResponse: "text",
  },
  BEPUSDT: {
    provider: "BEPUSDT",
    title: "BEpusdt",
    schemaVersion: 1,
    fields: [{ key: "baseUrl", label: "网关地址", type: "url", required: true }, { key: "appSecret", label: "应用密钥", type: "password", required: true, secret: true }, common.notifyUrl, common.returnUrl],
    defaults: { schemaVersion: 1, baseUrl: "", appSecret: "", notifyUrl: "", returnUrl: "" },
    parseConfig: parseBepusdtConfig,
    getChannels: () => [],
    createAdapter: (config) => createProviderAdapter("BEPUSDT", config),
    supportedCurrencies: ["CNY"],
    callbackResponse: "text",
  },
  STRIPE: {
    provider: "STRIPE",
    title: "Stripe",
    schemaVersion: 1,
    fields: [{ key: "secretKey", label: "Secret Key", type: "password", required: true, secret: true }, { key: "webhookSecret", label: "Webhook Secret", type: "password", required: true, secret: true }, { key: "currency", label: "币种", type: "select", required: true, options: [{ label: "CNY", value: "cny" }, { label: "USD", value: "usd" }, { label: "TWD", value: "twd" }, { label: "JPY", value: "jpy" }, { label: "EUR", value: "eur" }, { label: "GBP", value: "gbp" }] }, common.notifyUrl, common.returnUrl],
    defaults: { schemaVersion: 1, secretKey: "", webhookSecret: "", currency: "cny", notifyUrl: "", returnUrl: "" },
    parseConfig: parseStripeConfig,
    getChannels: () => [],
    createAdapter: (config) => createProviderAdapter("STRIPE", config),
    supportedCurrencies: "config",
    callbackResponse: "text",
  },
  HASHPAY: {
    provider: "HASHPAY",
    title: "HashPay",
    schemaVersion: 1,
    fields: [{ key: "baseUrl", label: "网关地址", type: "url", required: true }, { key: "merchantId", label: "商户 ID", type: "text", required: true }, { key: "privateKey", label: "PKCS#8 私钥", type: "textarea", required: true, secret: true }, { key: "currency", label: "币种", type: "text", required: true }, { ...common.notifyUrl, description: "请在 HashPay 商户后台填写此回调地址；HashPay 不支持按订单传回调地址。" }, common.returnUrl],
    defaults: { schemaVersion: 1, baseUrl: "", merchantId: "", privateKey: "", currency: "CNY", notifyUrl: "", returnUrl: "" },
    parseConfig: parseHashpayConfig,
    getChannels: () => [],
    createAdapter: (config) => createProviderAdapter("HASHPAY", config),
    supportedCurrencies: "config",
    callbackResponse: "text",
  },
  PERPAY: {
    provider: "PERPAY", title: "PerPay", schemaVersion: 1,
    fields: [{ key: "baseUrl", label: "PerPay 地址", type: "url", required: true }, { key: "apiSecret", label: "API Secret", type: "password", required: true, secret: true }, { key: "webhookSecret", label: "Webhook Secret", type: "password", required: true, secret: true }, common.notifyUrl, common.returnUrl],
    defaults: { schemaVersion: 1, baseUrl: "", apiSecret: "", webhookSecret: "", notifyUrl: "", returnUrl: "" },
    parseConfig: parsePerpayConfig, getChannels: () => [], createAdapter: (config) => createProviderAdapter("PERPAY", config), callbackResponse: "json",
    supportedCurrencies: ["CNY"],
  },
  MANUAL_QR: {
    provider: "MANUAL_QR",
    title: "个人收款码（半自动）",
    schemaVersion: 1,
    fields: [
      { key: "channels", label: "收款渠道", type: "multi_select", required: true, min: 1, options: [{ label: "支付宝", value: "alipay" }, { label: "微信", value: "wxpay" }], description: "买家扫你的个人收款码付款，按商品原价付款、备注填订单码；你在后台确认到账后系统自动发货。" },
      { key: "alipayQrImage", label: "支付宝收款码图片", type: "textarea", required: false, description: "填图片链接（https://...），或把收款码图片转成 base64 data URI 粘贴（data:image/png;base64,...）。启用支付宝渠道时必填，建议压缩到 100KB 以内。" },
      { key: "wxpayQrImage", label: "微信收款码图片", type: "textarea", required: false, description: "填图片链接（https://...），或把收款码图片转成 base64 data URI 粘贴（data:image/png;base64,...）。启用微信渠道时必填，建议压缩到 100KB 以内。" },
      { key: "notice", label: "买家提醒（可选）", type: "textarea", required: false, description: "显示在付款页的额外提醒，例如把付款截图发到你的频道/联系方式。" },
      { ...common.returnUrl, required: false },
    ],
    defaults: { schemaVersion: 1, channels: ["alipay", "wxpay"], alipayQrImage: "", wxpayQrImage: "", notice: "", returnUrl: "" },
    parseConfig: parseManualQrConfig,
    getChannels: (config) => "channels" in config ? config.channels : [],
    createAdapter: (config) => {
      // MANUAL_QR has no callback; a notifyUrl injected by generic admin
      // save flows must never reach (or break) the adapter config parse.
      const rest = { ...config };
      delete rest.notifyUrl;
      return createProviderAdapter("MANUAL_QR", rest);
    },
    supportedCurrencies: ["CNY"],
    callbackResponse: "text",
  },
};

const paymentNotifyPaths: Partial<Record<PaymentProviderKind, string>> = {
  ALIPAY: "/api/payments/alipay/notify",
  EPAY: "/api/payments/epay/notify",
  BEPUSDT: "/api/payments/bepusdt/notify",
  STRIPE: "/api/payments/stripe/notify",
  HASHPAY: "/api/payments/hashpay/notify",
  PERPAY: "/api/payments/perpay/notify",
};

export function getProviderDefinition(provider: string) {
  return paymentProviderDefinitions[provider as PaymentProviderKind];
}

export function getPaymentUrlPaths(provider: PaymentProviderKind, instanceKey?: string) {
  const base = paymentNotifyPaths[provider] ?? "";
  return {
    notifyUrl: base && instanceKey ? `${base}/${encodeURIComponent(instanceKey)}` : base,
    returnUrl: "/payment-result",
  };
}

export function getPaymentUrlDefaults(provider: PaymentProviderKind, siteUrl: string | null | undefined, instanceKey?: string) {
  if (!siteUrl) return { notifyUrl: "", returnUrl: "" };
  const origin = new URL(siteUrl).origin;
  const paths = getPaymentUrlPaths(provider, instanceKey);
  return {
    notifyUrl: `${origin}${paths.notifyUrl}`,
    returnUrl: `${origin}${paths.returnUrl}`,
  };
}

export function resolvePaymentUrls(provider: PaymentProviderKind, siteUrl: string | null | undefined, values: Record<string, unknown>, instanceKey?: string) {
  if (!siteUrl) return { notifyUrl: "", returnUrl: "" };
  const origin = new URL(siteUrl).origin;
  const paths = getPaymentUrlPaths(provider, instanceKey);
  const rawReturnUrl = typeof values.returnUrl === "string" && values.returnUrl.trim() ? values.returnUrl.trim() : paths.returnUrl;
  let returnPath: string;
  try {
    const url = new URL(rawReturnUrl, `${origin}/`);
    returnPath = `${url.pathname}${url.search}${url.hash}`;
  } catch {
    returnPath = paths.returnUrl;
  }
  return {
    notifyUrl: `${origin}${paths.notifyUrl}`,
    returnUrl: new URL(returnPath, `${origin}/`).toString(),
  };
}

export function getLegacyPaymentNotifyPath(provider: PaymentProviderKind) {
  return paymentNotifyPaths[provider] ?? "";
}

export function parseProviderConfig(provider: string, configJson: string) {
  const definition = getProviderDefinition(provider);
  if (!definition) throw new Error("PAYMENT_PROVIDER_NOT_IMPLEMENTED");
  let value: unknown;
  try { value = JSON.parse(configJson); } catch { throw new Error("PAYMENT_CONFIG_INVALID"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("PAYMENT_CONFIG_INVALID");
  const record = { ...(value as Record<string, unknown>) };
  // MANUAL_QR has no payment callback, but generic admin save flows may
  // have stored a notifyUrl alongside its config. Ignore that one key
  // (whatever its value) instead of silently marking the whole provider
  // invalid and dropping it from the storefront. Every other unknown key
  // still fails validation below.
  if (provider === "MANUAL_QR") delete record.notifyUrl;
  const allowed = new Set(["schemaVersion", ...definition.fields.map((field) => field.key)]);
  if (Object.keys(record).some((key) => !allowed.has(key))) throw new Error("PAYMENT_CONFIG_INVALID");
  // Validate against the same defaults the admin form pre-fills so fields added
  // after a configuration was stored do not invalidate it.
  validateJsonFormValues(definition.fields, { ...definition.defaults, ...record });
  return definition.parseConfig(JSON.stringify(record));
}

export function validateProviderRegistry() {
  const providers = Object.keys(paymentProviderDefinitions);
  if (new Set(providers).size !== providers.length) throw new Error("PAYMENT_PROVIDER_REGISTRY_DUPLICATE");
  for (const [provider, definition] of Object.entries(paymentProviderDefinitions)) {
    if (definition.provider !== provider || definition.schemaVersion !== 1 || definition.fields.some((field) => !field.key.trim())) throw new Error("PAYMENT_PROVIDER_REGISTRY_INVALID");
  }
  return true;
}

validateProviderRegistry();
