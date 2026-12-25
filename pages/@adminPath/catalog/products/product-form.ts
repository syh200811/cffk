import { z } from "zod";

import type { ContentTranslations } from "@/lib/content-translations";
import type { CustomFieldConfig } from "@/lib/custom-fields";
import type { WholesaleTierInput } from "@/lib/wholesale-pricing";

import type { onGetProductAdminDetail } from "@/server/catalog/admin.telefunc";

export const deliveryTypes = ["CARD_AUTO", "FIXED_CARD", "MANUAL", "EXPRESS"] as const;
export const productStatuses = ["DRAFT", "ACTIVE", "INACTIVE"] as const;

export const productFormSchema = z.object({
  id: z.number().int().positive().optional(),
  // 0 = 没选分类，保存时服务端自动用/建「默认分类」，不拦管理员上架。
  categoryId: z.number().int().min(0),
  name: z.string().trim().min(1, "还没填商品名").max(120, "商品名太长了，最多 120 个字"),

  // 留空自动生成（拼音/随机后缀），填了才校验格式。
  slug: z.string().trim().regex(/^([a-z0-9]+(?:-[a-z0-9]+)*)?$/, "链接名只能用小写英文、数字和连字符，或者留空自动生成"),
  subtitle: z.string().max(300, "副标题太长了，最多 300 个字"),
  coverImage: z.string(),
  description: z.string().max(100_000, "商品详情太长了"),
  manualDeliveryHint: z.string(),
  purchaseNote: z.string(),
  popupNotice: z.string(),
  showSoldCount: z.boolean(),

  status: z.enum(productStatuses),
  sort: z.number().int().min(0),
});

export type ProductForm = z.infer<typeof productFormSchema>;
export type ProductDetail = Awaited<ReturnType<typeof onGetProductAdminDetail>>;

export async function slugifyProductName(value: string) {
  const { slugifyLazy } = await import("@/lib/slugify-client");
  return slugifyLazy(value);
}

export function extractRichTextPlainText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function hasVisibleRichTextContent(html: string | null | undefined): boolean {
  if (!html) return false;
  if (/<img\b/i.test(html)) return true;
  return extractRichTextPlainText(html).length > 0;
}

export function defaultProductForm(categoryId: number | null = null): ProductForm {
  return { categoryId: categoryId ?? 0, name: "", slug: "", subtitle: "", coverImage: "", description: "", manualDeliveryHint: "", purchaseNote: "", popupNotice: "", showSoldCount: true, status: "ACTIVE", sort: 0 };
}

export function productDetailToForm(item: ProductDetail["product"]): ProductForm {
  return { id: item.id, categoryId: item.categoryId ?? 0, name: item.name, slug: item.slug, subtitle: item.subtitle ?? "", coverImage: item.coverImage ?? "", description: item.description ?? "", manualDeliveryHint: item.manualDeliveryHint ?? "", purchaseNote: item.purchaseNote ?? "", popupNotice: item.popupNotice ?? "", showSoldCount: item.showSoldCount !== false, status: item.status, sort: item.sort };
}

export type ProductDeliveryType = (typeof deliveryTypes)[number];

export type ProductSkuDraftInput = {
  name: string;
  price: string;
  originalPrice: string;
  costPrice: string;
  wholesaleTiers: WholesaleTierInput[];
  status: "ACTIVE" | "INACTIVE";
  deliveryType: ProductDeliveryType;
  fixedDeliveryContent: string;
  physicalStock: number | null;
  minBuy: number;
  maxBuy: number;
  sort: number;
};

export function formToSaveInput(form: ProductForm, skus: ProductSkuDraftInput[], deliveryType: ProductDeliveryType, translations?: ContentTranslations, customFields: CustomFieldConfig[] = [], paymentProviderIds: number[] | null = null) {
  // 发货方式在数据模型中仍属于 SKU；后台商品只允许一种方式，因此提交时统一写入每个 SKU。
  return {
    id: form.id,
    categoryId: form.categoryId || null,
    name: form.name,
    slug: form.slug,
    subtitle: form.subtitle,
    coverImage: form.coverImage,
    description: form.description,
    manualDeliveryHint: form.manualDeliveryHint,
    purchaseNote: form.purchaseNote,
    popupNotice: form.popupNotice,
    showSoldCount: form.showSoldCount,
    status: form.status,
    sort: form.sort,
    deliveryType,
    skus,
    translations,
    customFields,
    paymentProviderIds,
  };
}
