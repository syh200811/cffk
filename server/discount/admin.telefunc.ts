import { telefuncAction } from "@/server/telefunc-action";
import { asc, eq, inArray } from "drizzle-orm";
import { discountAmountsToCents, discountAmountsToYuan } from "@/lib/discount-amounts";
import { appError } from "@/lib/app-error";
import { dateTimeInTimezone } from "@/lib/site-timezone";
import { getSiteSettings, storeCurrency, storeExchangeRate } from "@/server/site/public-settings";
import { requireAdmin } from "@/server/telefunc-context";
import { discountCode, productV2 } from "@/database/drizzle/schema";


type DiscountType = "FIXED" | "PERCENT";

function getAdminDb() {
  const { db } = requireAdmin();
  return { db };
}
function code(value: string) { const result = value.trim().toUpperCase(); if (!/^[A-Z0-9_-]{2,64}$/.test(result)) appError("DISCOUNT_CODE_INVALID"); return result; }
function integer(value: number, field: string, min = 0) { if (!Number.isInteger(value) || value < min) appError(`${field}_INVALID`); return value; }
function parseProductIds(value?: string) { return [...new Set((value ?? "").split(",").map((item) => Number(item.trim())).filter((item) => Number.isInteger(item) && item > 0))]; }


async function internalOnGetDiscountCodes() {
  const { db } = getAdminDb();
  const records = await db.select().from(discountCode).orderBy(asc(discountCode.createdAt), asc(discountCode.id));
  // Resolve scope ids to product names for the admin list; ids whose product
  // was deleted are counted separately instead of silently looking like
  // "全部商品".
  const scopedIds = [...new Set(records.flatMap((record) => parseProductIds(record.productIds ?? undefined)))];
  const products = scopedIds.length
    ? await db.select({ id: productV2.id, name: productV2.name }).from(productV2).where(inArray(productV2.id, scopedIds))
    : [];
  const nameById = new Map(products.map((product) => [product.id, product.name]));
  return records.map((record) => {
    const ids = parseProductIds(record.productIds ?? undefined);
    const productNames = ids.map((id) => nameById.get(id)).filter((name): name is string => Boolean(name));
    return {
      ...record,
      ...discountAmountsToYuan(record.type, record.value, record.minAmount),
      productNames,
      missingProductCount: ids.length - productNames.length,
    };
  });
}

async function internalOnGetDiscountProductOptions() {
  const { db } = getAdminDb();
  return db
    .select({ id: productV2.id, name: productV2.name, slug: productV2.slug, status: productV2.status })
    .from(productV2)
    .orderBy(asc(productV2.sort), asc(productV2.id));
}

async function internalOnGetDiscountCurrency() {
  const { database } = requireAdmin();
  const settings = await getSiteSettings(database);
  return { currency: storeCurrency(settings), exchangeRate: storeExchangeRate(settings) };
}

async function internalOnSaveDiscountCode(input: { id?: number; code: string; type: DiscountType; value: string; minAmount?: string | null; maxUses?: number | null; productIds?: string; allProducts?: boolean; expiresAt?: string | null; isActive: boolean }) {
  const { database, db } = requireAdmin();
  const normalizedCode = code(input.code);
  const type: DiscountType = input.type === "PERCENT" ? "PERCENT" : "FIXED";
  const amounts = discountAmountsToCents(type, input.value, input.minAmount);
  const value = amounts.value;
  if (value === null || value < 1) appError("DISCOUNT_VALUE_INVALID");
  if (type === "PERCENT" && value > 100) appError("DISCOUNT_PERCENT_INVALID");
  const minAmount = amounts.minAmount;
  if (minAmount === null && input.minAmount && input.minAmount !== "0" && input.minAmount !== "0.00") appError("DISCOUNT_MIN_AMOUNT_INVALID");
  const maxUses = input.maxUses === null || input.maxUses === undefined || input.maxUses === 0 ? null : integer(input.maxUses, "DISCOUNT_MAX_USES", 1);
  let expiresAt: Date | null = null;
  if (input.expiresAt?.trim()) {
    try {
      expiresAt = dateTimeInTimezone(input.expiresAt, (await getSiteSettings(database)).timezone);
    } catch {
      appError("DISCOUNT_EXPIRES_AT_INVALID");
    }
  }
  // Scope must be explicit: an empty product selection never silently means
  // "全部商品" (e.g. after the previously selected products were deleted).
  // The client must send allProducts=true to widen a coupon to everything.
  const selectedIds = parseProductIds(input.productIds);
  let scopedProductIds: string | null = null;
  if (!input.allProducts) {
    if (!selectedIds.length) appError("DISCOUNT_SCOPE_REQUIRED");
    const existing = await db.select({ id: productV2.id }).from(productV2).where(inArray(productV2.id, selectedIds));
    if (existing.length !== selectedIds.length) appError("DISCOUNT_PRODUCT_NOT_FOUND");
    scopedProductIds = selectedIds.join(",");
  }
  const values = { code: normalizedCode, type, value, minAmount, maxUses, productIds: scopedProductIds, expiresAt, isActive: input.isActive, updatedAt: new Date() };
  try {
    if (input.id) {
      const [record] = await db.update(discountCode).set(values).where(eq(discountCode.id, input.id)).returning();
      if (!record) appError("DISCOUNT_NOT_FOUND");
      return record;
    }
    const [record] = await db.insert(discountCode).values({ ...values, createdAt: new Date() }).returning();
    return record;
  } catch (error) {
    if (String(error).includes("UNIQUE constraint failed")) appError("DISCOUNT_CODE_CONFLICT");
    throw error;
  }
}

async function internalOnSetDiscountCodeStatus(input: { id: number; isActive: boolean }) {
  const { db } = getAdminDb();
  const [record] = await db.update(discountCode).set({ isActive: input.isActive, updatedAt: new Date() }).where(eq(discountCode.id, input.id)).returning();
  if (!record) appError("DISCOUNT_NOT_FOUND");
  return record;
}

export const onGetDiscountCodes = telefuncAction(internalOnGetDiscountCodes);
export const onGetDiscountProductOptions = telefuncAction(internalOnGetDiscountProductOptions);
export const onGetDiscountCurrency = telefuncAction(internalOnGetDiscountCurrency);
export const onSaveDiscountCode = telefuncAction(internalOnSaveDiscountCode);
export const onSetDiscountCodeStatus = telefuncAction(internalOnSetDiscountCodeStatus);
