import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { createDrizzleDb } from "@/database/drizzle";
import { automaticDeliveryJob, customerAddress, discountCode, order, orderDelivery, productV2, productSku, supplierOrder } from "@/database/drizzle/schema";
import { getProductSku } from "@/server/catalog/sku";
import { invalidatePublicCatalogCache } from "@/server/catalog/public";
import { appError } from "@/lib/app-error";
import { BASE_CURRENCY, convertFromBaseMinor, convertToBaseMinor, formatMinor, isCurrencyCode, type CurrencyCode } from "@/lib/money";
import { parseWholesaleTiers, resolveSkuOrderPricing } from "@/lib/wholesale-pricing";
import { parseCustomFieldConfig, serializeCustomFieldSnapshot, validateCustomFieldValues } from "@/lib/custom-fields";
import { getSiteSettings, storeCurrency, storeExchangeRate } from "@/server/site/public-settings";
import { isJsonFormEmail } from "@/lib/json-form-values";
import { normalizeOrderEmail } from "@/lib/local-orders";
import { isUsernamePlaceholderEmail } from "@/lib/username-account";
import { canBuyerCancelOrder, canConfirmPayment } from "@/lib/order-state";
import { PRODUCT_TRANSLATION_FIELDS, SKU_TRANSLATION_FIELDS, localizeContentText, readContentTranslations } from "@/lib/content-translations";
import type { StorefrontLocale } from "@/lib/i18n/locale";
import { validateDiscountForItem, positiveInteger } from "@/server/discount/service";
import { allocateCardsForPaidOrder, countAvailableCards } from "@/server/inventory/allocator";
import { validateAddressId, validateAddressInput } from "@/server/address/validation";
import { generateOrderNo } from "@/server/order/order-number";
import { buyerVisibleOrderCondition } from "@/server/order/retention";
import { isOrderShortCode, manualQrShortCode, normalizeOrderShortCode } from "@/lib/manual-qr";
import { PaymentLogService } from "@/server/payment/log-service";
import type { AddressSnapshot, PaymentAddressInput } from "@/server/payment/types";
import type { PaymentProviderKind } from "@/server/payment/registry";
import { reportUnexpectedServerError } from "@/server/error-handling";
import { createSupplierOrder } from "@/server/supplier/purchase";
import { processSupplierOrder } from "@/server/supplier/process";
import { assertSupplierSkuOrderable } from "@/server/supplier/eligibility";


const DELIVERY_LEASE_MS = 5 * 60 * 1000;

type ContactType = "EMAIL" | "QQ" | "TELEGRAM" | "OTHER";
type PaymentProvider = "ALIPAY" | "EPAY" | "BEPUSDT" | "STRIPE" | "HASHPAY" | "PERPAY" | "MANUAL_QR";

export type CreateOrderInput = {
  productId: number;
  productSkuId: number;
  quantity: number;
  paymentProvider: PaymentProvider;
  paymentProviderId?: number;
  paymentProviderNameSnapshot?: string;
  paymentChannel?: string;
  contactType: ContactType;
  contactValue?: string;
  buyerNote?: string;
  customFields?: Array<{ id: string; value: string }>;
  customFieldsVersion?: string;
  locale?: StorefrontLocale;
  addressId?: number;
  address?: PaymentAddressInput;
  discountCode?: string;
  allowPendingPayment?: boolean;
  /** Buyer IP for guest pending-order caps; only its hash is stored. */
  clientIp?: string | null;
};

export type CreatedOrder = {
  id: number;
  orderNo: string;
  amount: number;
  currency: CurrencyCode;
  exchangeRate: number;
  baseAmount: number;
  originalAmount: number | null;
  discountAmount: number | null;
  discountCode: string | null;
  paymentStatus: "UNPAID" | "PAID";
  fulfillmentSource: "LOCAL" | "SUPPLIER";
};

function fail(code: string): never {
  appError(code);
}

function normalizePaymentChannel(provider: PaymentProvider, channel?: string) {
  const normalized = channel?.trim() || null;
  if (provider === "ALIPAY") return normalized ?? "web";
  if (provider === "EPAY") return normalized === "wxpay" ? "wxpay" : "alipay";
  return normalized;
}


/**
 * Contact info is optional at checkout: logged-in buyers need none (the
 * order is tied to their account) and guests may leave any free-text
 * contact (chat nickname / phone / email) or nothing at all. A real email
 * is stored as EMAIL so guest lookup/recovery by email keeps working;
 * anything else is stored verbatim with no email index. Internal
 * placeholder emails are never stored on an order.
 */
export function normalizeOrderContact(contactType: ContactType, value: string | undefined) {
  const normalized = value?.trim().slice(0, 200) || null;
  if (!normalized || isUsernamePlaceholderEmail(normalized)) {
    return { contactType: "OTHER" as ContactType, contactValue: null, contactEmailNormalized: null };
  }
  if (isJsonFormEmail(normalized)) {
    return { contactType: "EMAIL" as ContactType, contactValue: normalized, contactEmailNormalized: normalizeOrderEmail(normalized) };
  }
  return {
    contactType: (contactType === "QQ" || contactType === "TELEGRAM" ? contactType : "OTHER") as ContactType,
    contactValue: normalized,
    contactEmailNormalized: null,
  };
}

/**
 * Who may read/act on an order: the owning account, a guest whose order
 * email matches, or — for guest orders placed without an email — anyone
 * holding the full (128-bit random) order number. Orders that do have an
 * email still require it, so existing guest orders keep their protection.
 */
export function orderAccessCondition(ownerUserId: string | null, email?: string) {
  const normalizedEmail = normalizeOrderEmail(email ?? "");
  const guestAccess = and(
    isNull(order.ownerUserId),
    or(
      isNull(order.contactEmailNormalized),
      normalizedEmail
        ? and(eq(order.contactType, "EMAIL"), eq(order.contactEmailNormalized, normalizedEmail))
        : sql`0 = 1`,
    ),
  );
  if (!ownerUserId) return guestAccess;
  if (!normalizedEmail) return eq(order.ownerUserId, ownerUserId);
  // A logged-in buyer who also supplies an email (the checkout page always
  // sends the contact it collected) must still reach their own account
  // orders, and may additionally reach guest orders under that email —
  // exactly what a guest presenting the same email could already do, so
  // this widens usability without weakening the ownership check.
  return or(eq(order.ownerUserId, ownerUserId), guestAccess);
}

/**
 * Pending-order caps per buyer identity. Unclaimed orders auto-close in
 * 5 minutes, but five of them can still pin reserved card stock; claimed
 * ("我已付款") orders wait up to 24h for merchant confirmation, so their
 * cap is tighter. Closed/paid orders never count.
 */
export const MAX_UNCLAIMED_PENDING_ORDERS = 5;
export const MAX_CLAIMED_PENDING_ORDERS = 3;

export async function hashBuyerIp(clientIp: string | null | undefined): Promise<string | null> {
  const normalized = clientIp?.trim();
  if (!normalized) return null;
  const payload = new TextEncoder().encode(`order-buyer-ip:${normalized}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", payload));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type PendingIdentity = { ownerUserId: string } | { buyerIpHash: string };

function pendingIdentityCondition(identity: PendingIdentity) {
  // The IP dimension counts every pending order from that IP, account or
  // guest: it stacks on top of the per-account cap so rotating accounts
  // from one IP cannot hoard reserved stock either.
  return "ownerUserId" in identity
    ? eq(order.ownerUserId, identity.ownerUserId)
    : eq(order.buyerIpHash, identity.buyerIpHash);
}

function pendingIdentitySql(identity: PendingIdentity) {
  return "ownerUserId" in identity
    ? { condition: "ownerUserId = ?", value: identity.ownerUserId }
    : { condition: "buyerIpHash = ?", value: identity.buyerIpHash };
}

async function countPendingOrders(db: ReturnType<typeof createDrizzleDb>, identity: PendingIdentity) {
  const [row] = await db
    .select({
      unclaimed: sql<number>`coalesce(sum(case when ${order.buyerClaimedPaidAt} is null then 1 else 0 end), 0)`,
      claimed: sql<number>`coalesce(sum(case when ${order.buyerClaimedPaidAt} is not null then 1 else 0 end), 0)`,
    })
    .from(order)
    .where(and(eq(order.status, "PENDING"), eq(order.paymentStatus, "UNPAID"), pendingIdentityCondition(identity)));
  return { unclaimed: Number(row?.unclaimed ?? 0), claimed: Number(row?.claimed ?? 0) };
}

function assertPendingOrderCaps(counts: { unclaimed: number; claimed: number }) {
  if (counts.claimed >= MAX_CLAIMED_PENDING_ORDERS) fail("ORDER_TOO_MANY_CLAIMED_PENDING");
  if (counts.unclaimed >= MAX_UNCLAIMED_PENDING_ORDERS) fail("ORDER_TOO_MANY_PENDING");
}

function addressSnapshot(address: PaymentAddressInput): AddressSnapshot {
  const validated = validateAddressInput(address);
  return {
    version: 1,
    recipientName: validated.recipientName,
    phone: validated.phone,
    country: validated.country,
    province: validated.province,
    city: validated.city,
    district: validated.district,
    addressLine: validated.addressLine,
    postalCode: validated.postalCode,
  };
}

async function resolveAddressSnapshot(db: ReturnType<typeof createDrizzleDb>, input: CreateOrderInput, ownerUserId: string | null) {
  if (ownerUserId && input.addressId !== undefined) {
    const addressId = validateAddressId(input.addressId);
    const [stored] = await db.select({
      recipientName: customerAddress.recipientName,
      phone: customerAddress.phone,
      country: customerAddress.country,
      province: customerAddress.province,
      city: customerAddress.city,
      district: customerAddress.district,
      addressLine: customerAddress.addressLine,
      postalCode: customerAddress.postalCode,
    }).from(customerAddress).where(and(eq(customerAddress.id, addressId), eq(customerAddress.userId, ownerUserId))).limit(1);
    if (!stored) fail("ADDRESS_NOT_FOUND");
    return { version: 1, ...stored } satisfies AddressSnapshot;
  }
  return addressSnapshot(input.address as PaymentAddressInput);
}




export async function createOrder(database: D1Database, input: CreateOrderInput, ownerUserId: string | null): Promise<CreatedOrder> {
  invalidatePublicCatalogCache();
  const db = createDrizzleDb(database);
  const productId = positiveInteger(input.productId, "PRODUCT_ID");
  const requestedQuantity = positiveInteger(input.quantity, "QUANTITY");
  const contact = normalizeOrderContact(input.contactType, input.contactValue);
  const [item] = await db.select().from(productV2).where(and(eq(productV2.id, productId), eq(productV2.status, "ACTIVE"))).limit(1);
  if (!item) fail("PRODUCT_NOT_AVAILABLE");
  const sku = await getProductSku(db, item.id, positiveInteger(input.productSkuId, "PRODUCT_SKU_ID"));

  const isSupplier = sku.fulfillmentSource === "SUPPLIER";
  if (isSupplier && sku.deliveryType !== "SUPPLIER") fail("SUPPLIER_FULFILLMENT_INVALID");
  if (!isSupplier && sku.deliveryType === "SUPPLIER") fail("PRODUCT_DELIVERY_TYPE_INVALID");
  if (sku.deliveryType === "FIXED_CARD" && requestedQuantity !== 1) fail("PRODUCT_QUANTITY_INVALID");
  if (requestedQuantity < sku.minBuy || requestedQuantity > sku.maxBuy) fail("PRODUCT_QUANTITY_INVALID");
  const quantity = sku.deliveryType === "FIXED_CARD" ? 1 : requestedQuantity;
  if (isSupplier) await assertSupplierSkuOrderable(database, sku.id, quantity);
  if (!isSupplier && sku.deliveryType === "CARD_AUTO" && (await countAvailableCards(database, sku.id)) < quantity) fail("PRODUCT_STOCK_NOT_ENOUGH");
  if (!isSupplier && sku.deliveryType === "FIXED_CARD" && !sku.fixedDeliveryContent?.trim()) fail("PRODUCT_FIXED_CONTENT_MISSING");
  const addressSnapshotJson = !isSupplier && sku.deliveryType === "EXPRESS"
    ? JSON.stringify(await resolveAddressSnapshot(db, input, ownerUserId))
    : null;
  const customFieldsSnapshotJson = isSupplier
    ? null
    : serializeCustomFieldSnapshot(validateCustomFieldValues(parseCustomFieldConfig(item.customFieldsJson), input.customFields, input.customFieldsVersion, input.locale));

  const wholesaleTiers = !isSupplier && sku.deliveryType !== "FIXED_CARD" ? parseWholesaleTiers(sku.wholesalePricingJson) : [];
  const pricing = resolveSkuOrderPricing(sku.price, wholesaleTiers, quantity);
  const originalAmount = pricing.baseSubtotalMinor;
  let discountId: number | null = null;
  let discountCodeValue: string | null = null;
  let discountAmount = 0;
  if (input.discountCode?.trim()) {
    if (pricing.isWholesale) fail("DISCOUNT_CODE_NOT_STACKABLE_WITH_WHOLESALE");
    const validated = await validateDiscountForItem(db, sku, quantity, input.discountCode);
    discountId = validated.id;
    discountCodeValue = validated.code;
    discountAmount = validated.discountAmount;
  }

  const reservePhysical = !isSupplier && (sku.deliveryType === "MANUAL" || sku.deliveryType === "EXPRESS" || sku.deliveryType === "FIXED_CARD") && sku.physicalStock !== null;
  const now = Date.now();

  // Prices are stored in CNY; customers are charged in the store's current
  // currency. The rate is snapshotted on the order so refunds and reports do
  // not depend on later settings changes.
  const site = await getSiteSettings(database);
  const currency = storeCurrency(site);
  const exchangeRate = storeExchangeRate(site);
  const unitPrice = convertFromBaseMinor(pricing.baseUnitPriceMinor, currency, exchangeRate);
  const chargeOriginalAmount = convertFromBaseMinor(originalAmount, currency, exchangeRate);
  const chargeDiscountAmount = convertFromBaseMinor(discountAmount, currency, exchangeRate);
  const amount = Math.max(0, chargeOriginalAmount - chargeDiscountAmount);
  const baseAmount = convertToBaseMinor(amount, currency, exchangeRate);
  if (amount > 0 && input.allowPendingPayment === false) fail("PAYMENT_ADAPTER_NOT_AVAILABLE");
  const buyerIpHash = await hashBuyerIp(input.clientIp);
  // Caps stack: accounts are capped by user id AND by buyer IP (when the
  // IP is known), guests by IP alone. With neither identity (local dev
  // without a forwarded IP) there is nothing to cap and checkout must not
  // break, so the check is skipped rather than bucketing everyone.
  const pendingIdentities: PendingIdentity[] = [
    ...(ownerUserId ? [{ ownerUserId } satisfies PendingIdentity] : []),
    ...(buyerIpHash ? [{ buyerIpHash } satisfies PendingIdentity] : []),
  ];
  for (const identity of pendingIdentities) assertPendingOrderCaps(await countPendingOrders(db, identity));
  const orderNo = generateOrderNo();
  const paymentChannel = normalizePaymentChannel(input.paymentProvider, input.paymentChannel);
  const productTranslations = readContentTranslations(item.translationsJson, PRODUCT_TRANSLATION_FIELDS);
  const productNameSnapshot = localizeContentText(item.name, productTranslations, input.locale, "name") ?? item.name;
  const productSkuNameSnapshot = localizeContentText(sku.name, readContentTranslations(sku.translationsJson, SKU_TRANSLATION_FIELDS), input.locale, "name") ?? sku.name;
  const statements: D1PreparedStatement[] = [
    database.prepare("INSERT INTO `order` (orderNo, ownerUserId, productId, productSkuId, productNameSnapshot, productSkuNameSnapshot, unitPrice, quantity, amount, currency, exchangeRate, baseAmount, contactType, contactValue, contactEmailNormalized, buyerIpHash, buyerNote, customFieldsJson, paymentProviderId, paymentProviderNameSnapshot, locale, addressSnapshotJson, paymentProvider, paymentChannel, fulfillmentSourceSnapshot, deliveryTypeSnapshot, fixedDeliveryContentSnapshot, physicalStockReserved, discountCodeId, discountCodeStr, originalAmount, discountAmount, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(
      orderNo, ownerUserId, item.id, sku.id, productNameSnapshot, productSkuNameSnapshot, unitPrice, quantity, amount, currency, exchangeRate, baseAmount, contact.contactType, contact.contactValue,
      contact.contactEmailNormalized, buyerIpHash, input.buyerNote?.trim().slice(0, 500) || null,
      customFieldsSnapshotJson,
      input.paymentProviderId ?? null,
      input.paymentProviderNameSnapshot?.trim() || null,
      input.locale ?? null,
      addressSnapshotJson, input.paymentProvider, paymentChannel, sku.fulfillmentSource, sku.deliveryType,
      sku.deliveryType === "FIXED_CARD" ? sku.fixedDeliveryContent!.trim() : null, reservePhysical ? 1 : 0,
      discountId, discountCodeValue, discountId === null ? null : chargeOriginalAmount, discountId === null ? null : chargeDiscountAmount,
      now, now,
    ),
  ];
  if (pendingIdentities.length) {
    // Atomic re-check inside the batch (the pre-check above only picks the
    // friendly error): concurrent creates cannot slip past the caps, and
    // running before the INSERT keeps this order out of its own count.
    const guardConditions: string[] = [];
    const guardValues: string[] = [];
    for (const identity of pendingIdentities) {
      const { condition, value } = pendingIdentitySql(identity);
      guardConditions.push(
        `(SELECT count(*) FROM \`order\` WHERE status = 'PENDING' AND paymentStatus = 'UNPAID' AND buyerClaimedPaidAt IS NULL AND ${condition}) < ${MAX_UNCLAIMED_PENDING_ORDERS}`,
        `(SELECT count(*) FROM \`order\` WHERE status = 'PENDING' AND paymentStatus = 'UNPAID' AND buyerClaimedPaidAt IS NOT NULL AND ${condition}) < ${MAX_CLAIMED_PENDING_ORDERS}`,
      );
      guardValues.push(value, value);
    }
    statements.unshift(
      database.prepare(`INSERT INTO transactionGuard (id, value) VALUES (1, CASE WHEN
        ${guardConditions.join("\n        AND ")}
        THEN 1 ELSE 0 END) ON CONFLICT(id) DO UPDATE SET value = excluded.value`).bind(...guardValues),
    );
  }
  const reserveCards = !isSupplier && sku.deliveryType === "CARD_AUTO";
  if (reserveCards) {
    // Pin this order's cards in the same batch: pending orders hold real
    // stock, so the storefront count (UNUSED only) can never oversell and
    // a paid order always has its cards waiting in the allocator.
    statements.push(
      database.prepare("UPDATE card SET status = 'RESERVED', orderId = (SELECT id FROM `order` WHERE orderNo = ?), updatedAt = ? WHERE id IN (SELECT id FROM card WHERE productSkuId = ? AND status = 'UNUSED' ORDER BY id LIMIT ?)").bind(orderNo, now, sku.id, quantity),
      database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, CASE WHEN changes() = ? THEN 1 ELSE 0 END) ON CONFLICT(id) DO UPDATE SET value = excluded.value").bind(quantity),
    );
  }
  if (reservePhysical) {
    statements.push(
      database.prepare("UPDATE productSku SET physicalStock = physicalStock - ?, updatedAt = ? WHERE id = ? AND physicalStock >= ?").bind(quantity, now, sku.id, quantity),
      database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
    );
  }
  if (discountId !== null) {
    statements.push(
      // Re-check expiry at reserve time: validation above may have run
      // moments before the coupon lapsed.
      database.prepare("UPDATE discountCode SET reservedCount = reservedCount + 1, updatedAt = ? WHERE id = ? AND isActive = 1 AND (expiresAt IS NULL OR expiresAt > ?) AND (maxUses IS NULL OR usedCount + reservedCount < maxUses)").bind(now, discountId, now),
      database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
    );
  }
  try {
    await database.batch(statements);
  } catch (cause) {
    if (String(cause).includes("transactionGuard_value_check")) {
      for (const identity of pendingIdentities) assertPendingOrderCaps(await countPendingOrders(db, identity));
      if (reserveCards && (await countAvailableCards(database, sku.id)) < quantity) fail("PRODUCT_STOCK_NOT_ENOUGH");
      if (reservePhysical) {
        const [currentSku] = await db.select({ physicalStock: productSku.physicalStock }).from(productSku).where(eq(productSku.id, sku.id)).limit(1);
        if ((currentSku?.physicalStock ?? 0) < quantity) fail("PRODUCT_STOCK_NOT_ENOUGH");
      }
      if (discountId !== null) {
        const [currentDiscount] = await db.select({ isActive: discountCode.isActive, maxUses: discountCode.maxUses, usedCount: discountCode.usedCount, reservedCount: discountCode.reservedCount, expiresAt: discountCode.expiresAt }).from(discountCode).where(eq(discountCode.id, discountId)).limit(1);
        if (currentDiscount?.expiresAt && currentDiscount.expiresAt.getTime() <= now) fail("DISCOUNT_CODE_EXPIRED");
        if (!currentDiscount || !currentDiscount.isActive || (currentDiscount.maxUses !== null && currentDiscount.usedCount + currentDiscount.reservedCount >= currentDiscount.maxUses)) fail("DISCOUNT_CODE_EXHAUSTED");
      }
    }
    throw cause;
  }
  const [created] = await db.select({ id: order.id }).from(order).where(eq(order.orderNo, orderNo)).limit(1);
  if (!created) fail("ORDER_CREATE_FAILED");
  return { id: created.id, orderNo, amount, currency, exchangeRate, baseAmount, originalAmount: discountId === null ? null : chargeOriginalAmount, discountAmount: discountId === null ? null : chargeDiscountAmount, discountCode: discountCodeValue, paymentStatus: "UNPAID", fulfillmentSource: sku.fulfillmentSource };
}

export type PaymentConfirmationResult = {
  outcome: "CONFIRMED" | "ALREADY_PAID" | "PAYMENT_EXCEPTION" | "NOT_PAYABLE" | "DELIVERY_PENDING" | "DELIVERY_FAILED";
  deliveryError?: string;
};

export type ConfirmOrderPaymentOptions = {
  scheduleBackground?: (promise: Promise<unknown>) => void;
};

export async function confirmOrderPayment(database: D1Database, orderId: number, options: ConfirmOrderPaymentOptions = {}): Promise<PaymentConfirmationResult> {
  invalidatePublicCatalogCache();
  const db = createDrizzleDb(database);
  const [record] = await db.select({ status: order.status, paymentStatus: order.paymentStatus, amount: order.amount, discountCodeId: order.discountCodeId, fulfillmentSource: order.fulfillmentSourceSnapshot, deliveryType: order.deliveryTypeSnapshot, productSkuId: order.productSkuId, quantity: order.quantity }).from(order).where(eq(order.id, orderId)).limit(1);
  if (!record) fail("ORDER_NOT_FOUND");
  if (record.paymentStatus === "PAID") {
    if (record.fulfillmentSource === "SUPPLIER") {
      const supplierTask = await createSupplierOrder(database, orderId);
      if (supplierTask?.id && !["supplied", "refunded"].includes(supplierTask.state)) {
        if (options.scheduleBackground) {
          options.scheduleBackground(
            processSupplierOrder(database, supplierTask.id).catch((cause) =>
              reportUnexpectedServerError("supplier-order-background", cause, { orderId, supplierOrderId: supplierTask.id }),
            ),
          );
        } else {
          await processSupplierOrder(database, supplierTask.id);
        }
      }
    }
    const delivery = await deliverPaidOrder(database, orderId);
    return { outcome: delivery.status === "FAILED" ? "DELIVERY_FAILED" : "ALREADY_PAID", deliveryError: delivery.errorCode };
  }
  if (record.status === "CLOSED" && record.paymentStatus === "UNPAID") return { outcome: "PAYMENT_EXCEPTION" };
  if (!canConfirmPayment(record.status, record.paymentStatus)) return { outcome: "NOT_PAYABLE" };

  // Mark paid orders PAID before upstream fulfillment so an upstream API blip
  // never leaves a confirmed payment stuck as UNPAID; zero-value orders still
  // fail fast on missing SKUs or roll back if creation/submission fails.
  if (record.fulfillmentSource === "SUPPLIER" && record.amount === 0 && record.productSkuId === null) {
    return { outcome: "DELIVERY_FAILED", deliveryError: "SUPPLIER_SKU_MISSING" };
  }

  const now = Date.now();
  const statements: D1PreparedStatement[] = [];
  if (record.discountCodeId !== null) {
    statements.push(
      database.prepare("UPDATE discountCode SET reservedCount = reservedCount - 1, usedCount = usedCount + 1, updatedAt = ? WHERE id = ? AND reservedCount > 0 AND EXISTS (SELECT 1 FROM `order` WHERE id = ? AND status = 'PENDING' AND paymentStatus = 'UNPAID')").bind(now, record.discountCodeId, orderId),
      database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
    );
  }
  statements.push(
    database.prepare("UPDATE `order` SET status = 'PAID', paymentStatus = 'PAID', paidAt = ?, updatedAt = ? WHERE id = ? AND status = 'PENDING' AND paymentStatus = 'UNPAID'").bind(now, now, orderId),
    database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
  );
  if (record.fulfillmentSource === "LOCAL" && (record.deliveryType === "CARD_AUTO" || record.deliveryType === "FIXED_CARD")) {
    statements.push(database.prepare("INSERT INTO automaticDeliveryJob (orderId, status, attemptCount, createdAt, updatedAt) SELECT id, 'PENDING', 0, ?, ? FROM `order` WHERE id = ? AND paymentStatus = 'PAID' ON CONFLICT(orderId) DO NOTHING").bind(now, now, orderId));
  }
  statements.push(database.prepare("INSERT INTO orderEvent (eventKey, orderId, scene, status, attemptCount, availableAt, createdAt, updatedAt) SELECT 'order-paid:' || id, id, 'ORDER_PAID', 'PENDING', 0, ?, ?, ? FROM `order` WHERE id = ? AND paymentStatus = 'PAID' ON CONFLICT(eventKey) DO NOTHING").bind(now, now, now, orderId));
  try {
    await database.batch(statements);
  } catch {
    const [current] = await db.select({ paymentStatus: order.paymentStatus }).from(order).where(eq(order.id, orderId)).limit(1);
    if (current?.paymentStatus !== "PAID") return { outcome: "NOT_PAYABLE" };
  }

  if (record.fulfillmentSource === "SUPPLIER") {
    const supplierTask = await createSupplierOrder(database, orderId);
    if (!supplierTask?.id) {
      if (record.amount === 0) {
        await database.prepare("UPDATE `order` SET status = 'PENDING', paymentStatus = 'UNPAID', paidAt = NULL, updatedAt = ? WHERE id = ? AND amount = 0 AND paymentStatus = 'PAID'").bind(Date.now(), orderId).run();
      }
      return { outcome: "DELIVERY_FAILED", deliveryError: "SUPPLIER_ORDER_CREATE_FAILED" };
    }
    if (record.amount > 0 && options.scheduleBackground) {
      options.scheduleBackground(
        processSupplierOrder(database, supplierTask.id).catch((cause) =>
          reportUnexpectedServerError("supplier-order-background", cause, { orderId, supplierOrderId: supplierTask.id }),
        ),
      );
    } else {
      const supplierResult = await processSupplierOrder(database, supplierTask.id);
      if (supplierResult.status === "failed") {
        // A zero-value supplier order has no payment to protect. If purchase
        // failed before an upstream order was created, undo the local payment
        // state instead of reporting a successful order with no upstream order.
        if (record.amount === 0) {
          const [currentTask] = await db.select({ upstreamOrderId: supplierOrder.upstreamOrderId }).from(supplierOrder).where(eq(supplierOrder.id, supplierTask.id)).limit(1);
          if (!currentTask?.upstreamOrderId) {
            const rollbackAt = Date.now();
            await database.batch([
              database.prepare("DELETE FROM supplierOrder WHERE id = ? AND upstreamOrderId IS NULL AND (leaseUntil IS NULL OR leaseUntil <= ?)").bind(supplierTask.id, rollbackAt),
              database.prepare("UPDATE `order` SET status = 'PENDING', paymentStatus = 'UNPAID', paidAt = NULL, updatedAt = ? WHERE id = ? AND amount = 0 AND paymentStatus = 'PAID' AND (SELECT changes()) = 1").bind(rollbackAt, orderId),
            ]);
          }
        }
        return { outcome: "DELIVERY_FAILED", deliveryError: supplierResult.errorCode };
      }
    }
  }
  const delivery = await deliverPaidOrder(database, orderId);
  if (delivery.status === "FAILED") return { outcome: "DELIVERY_FAILED", deliveryError: delivery.errorCode };
  if (delivery.status === "PENDING") return { outcome: "DELIVERY_PENDING" };
  return { outcome: "CONFIRMED" };
}

export type DeliveryResult = { status: "DELIVERED" | "PENDING" | "FAILED" | "NOT_AUTOMATIC"; errorCode?: string };

async function claimAutomaticDelivery(database: D1Database, orderId: number, token: string, now: Date) {
  const leaseUntil = now.getTime() + DELIVERY_LEASE_MS;
  try {
    await database.batch([
      database.prepare(`UPDATE \`order\` SET deliveryStatus = 'DELIVERING', deliveryToken = ?, deliveryLeaseUntil = ?, updatedAt = ?
        WHERE id = ? AND paymentStatus = 'PAID' AND fulfillmentSourceSnapshot = 'LOCAL' AND deliveryTypeSnapshot IN ('CARD_AUTO', 'FIXED_CARD') AND deliveryStatus != 'DELIVERED'
          AND (deliveryStatus IN ('NOT_DELIVERED', 'FAILED') OR (deliveryStatus = 'DELIVERING' AND deliveryLeaseUntil < ?))
          AND (deliveryTypeSnapshot = 'FIXED_CARD' OR NOT EXISTS (SELECT 1 FROM automaticDeliveryJob earlier JOIN \`order\` earlierOrder ON earlierOrder.id = earlier.orderId WHERE earlier.id < (SELECT id FROM automaticDeliveryJob WHERE orderId = ?) AND earlier.status IN ('PENDING', 'PROCESSING') AND earlierOrder.deliveryTypeSnapshot = 'CARD_AUTO'))`)
        .bind(token, leaseUntil, now.getTime(), orderId, now.getTime(), orderId),
      database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
      database.prepare("UPDATE automaticDeliveryJob SET status = 'PROCESSING', leaseUntil = ?, attemptCount = attemptCount + 1, updatedAt = ? WHERE orderId = ? AND status IN ('PENDING', 'PROCESSING', 'FAILED')").bind(leaseUntil, now.getTime(), orderId),
      database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
    ]);
    return true;
  } catch {
    return false;
  }
}

export async function deliverPaidOrder(database: D1Database, orderId: number): Promise<DeliveryResult> {
  const db = createDrizzleDb(database);
  const [record] = await db.select({ id: order.id, productId: order.productId, productSkuId: order.productSkuId, quantity: order.quantity, paymentStatus: order.paymentStatus, deliveryStatus: order.deliveryStatus, fulfillmentSource: order.fulfillmentSourceSnapshot, deliveryType: order.deliveryTypeSnapshot, fixedDeliveryContent: order.fixedDeliveryContentSnapshot }).from(order).where(eq(order.id, orderId)).limit(1);
  if (!record) fail("ORDER_NOT_FOUND");
  if (record.paymentStatus !== "PAID") fail("ORDER_NOT_PAID");
  if (record.deliveryStatus === "DELIVERED") return { status: "DELIVERED" };
  if (record.fulfillmentSource === "SUPPLIER") return { status: "PENDING" };
  if (record.deliveryType === "MANUAL" || record.deliveryType === "EXPRESS") return { status: "NOT_AUTOMATIC" };
  if (record.deliveryType !== "CARD_AUTO" && record.deliveryType !== "FIXED_CARD") fail("PRODUCT_DELIVERY_TYPE_INVALID");

  const token = crypto.randomUUID();
  const now = new Date();
  if (!(await claimAutomaticDelivery(database, orderId, token, now))) return { status: "PENDING" };
  const deliveryType = record.deliveryType === "FIXED_CARD" ? "FIXED_CARD" as const : "CARD" as const;
  try {
    const contents = record.deliveryType === "FIXED_CARD"
      ? (record.fixedDeliveryContent?.trim() ? [record.fixedDeliveryContent.trim()] : fail("FIXED_DELIVERY_CONTENT_MISSING"))
      : (record.productSkuId === null ? fail("PRODUCT_SKU_NOT_AVAILABLE") : (await allocateCardsForPaidOrder(database, orderId, record.quantity, record.productSkuId)).map((item) => item.content));
    const completedAt = Date.now();
    await database.batch([
      database.prepare("INSERT INTO orderDelivery (orderId, deliveryType, attemptToken, contentSnapshot, errorCode, status, createdAt) SELECT id, ?, ?, ?, NULL, 'SUCCESS', ? FROM `order` WHERE id = ? AND deliveryStatus = 'DELIVERING' AND deliveryToken = ?").bind(deliveryType, token, JSON.stringify(contents), completedAt, orderId, token),
      database.prepare("UPDATE `order` SET status = 'DELIVERED', deliveryStatus = 'DELIVERED', deliveryToken = NULL, deliveryLeaseUntil = NULL, deliveredAt = ?, updatedAt = ? WHERE id = ? AND deliveryStatus = 'DELIVERING' AND deliveryToken = ?").bind(completedAt, completedAt, orderId, token),
      database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
      database.prepare("UPDATE automaticDeliveryJob SET status = 'SUCCESS', leaseUntil = NULL, lastError = NULL, updatedAt = ? WHERE orderId = ? AND status = 'PROCESSING'").bind(completedAt, orderId),
      database.prepare("INSERT INTO orderEvent (eventKey, orderId, scene, status, attemptCount, availableAt, createdAt, updatedAt) SELECT ?, id, 'DELIVERY_SUCCESS', 'PENDING', 0, ?, ?, ? FROM `order` WHERE id = ? AND deliveryStatus = 'DELIVERED' ON CONFLICT(eventKey) DO NOTHING").bind(`delivery-success:${token}`, completedAt, completedAt, completedAt, orderId),
    ]);
    return { status: "DELIVERED" };
  } catch (cause) {
    const errorCode = cause instanceof Error ? cause.message : "DELIVERY_FAILED";
    const failedAt = Date.now();
    await database.batch([
      database.prepare("INSERT INTO orderDelivery (orderId, deliveryType, attemptToken, contentSnapshot, errorCode, status, createdAt) SELECT id, ?, ?, NULL, ?, 'FAILED', ? FROM `order` WHERE id = ? AND deliveryStatus = 'DELIVERING' AND deliveryToken = ?").bind(deliveryType, token, errorCode, failedAt, orderId, token),
      database.prepare("UPDATE `order` SET status = 'FAILED', deliveryStatus = 'FAILED', deliveryToken = NULL, deliveryLeaseUntil = NULL, deliveredAt = NULL, updatedAt = ? WHERE id = ? AND deliveryStatus = 'DELIVERING' AND deliveryToken = ?").bind(failedAt, orderId, token),
      database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
      database.prepare("UPDATE automaticDeliveryJob SET status = 'FAILED', leaseUntil = NULL, lastError = ?, updatedAt = ? WHERE orderId = ? AND status = 'PROCESSING'").bind(errorCode, failedAt, orderId),
      database.prepare("INSERT INTO orderEvent (eventKey, orderId, scene, errorMessage, status, attemptCount, availableAt, createdAt, updatedAt) SELECT ?, id, 'DELIVERY_FAILED', ?, 'PENDING', 0, ?, ?, ? FROM `order` WHERE id = ? AND deliveryStatus = 'FAILED' ON CONFLICT(eventKey) DO NOTHING").bind(`delivery-failed:${token}`, errorCode, failedAt, failedAt, failedAt, orderId),
    ]);
    return { status: "FAILED", errorCode };
  }
}

export async function processPendingAutomaticDeliveries(database: D1Database, limit = 50) {
  const db = createDrizzleDb(database);
  const jobs = await db.select({ orderId: automaticDeliveryJob.orderId, deliveryType: order.deliveryTypeSnapshot }).from(automaticDeliveryJob).innerJoin(order, eq(order.id, automaticDeliveryJob.orderId)).where(and(eq(order.fulfillmentSourceSnapshot, "LOCAL"), or(eq(automaticDeliveryJob.status, "PENDING"), eq(automaticDeliveryJob.status, "PROCESSING")))).orderBy(asc(automaticDeliveryJob.id)).limit(limit);
  let delivered = 0;
  let failed = 0;
  let cardQueueBlocked = false;
  let attempted = 0;
  for (const job of jobs) {
    if (job.deliveryType === "CARD_AUTO" && cardQueueBlocked) continue;
    attempted += 1;
    const result = await deliverPaidOrder(database, job.orderId);
    if (result.status === "DELIVERED") delivered += 1;
    if (result.status === "FAILED") failed += 1;
    if (job.deliveryType === "CARD_AUTO" && result.status === "PENDING") cardQueueBlocked = true;
  }
  return { attempted, delivered, failed };
}

export type QueriedOrder = {
  orderNo: string;
  status: "PENDING" | "PAID" | "DELIVERED" | "CLOSED" | "FAILED";
  paymentStatus: "UNPAID" | "PAID" | "FAILED";
  deliveryStatus: "NOT_DELIVERED" | "DELIVERING" | "DELIVERED" | "FAILED";
  paymentProvider: string;
  paymentChannel: string | null;
  productName: string;
  skuName: string | null;
  quantity: number;
  amount: string;
  currency: CurrencyCode;
  baseAmount: string;
  exchangeRate: number;
  createdAt: Date;
  deliveries: string[];
  /** Exact payable amount in minor units (the item price; no tail). */
  payableAmount: number | null;
  /** MANUAL_QR: short order code for the payment remark. */
  shortCode: string;
  /** MANUAL_QR: buyer tapped "I have paid", awaiting merchant confirmation. */
  buyerClaimedPaidAt: Date | null;
  /** Buyer cancelled this unpaid order themselves (status CLOSED). */
  cancelledAt: Date | null;
  /** Contact the buyer left at checkout, for the buyer detail view. */
  contactType: ContactType;
  contactValue: string | null;
  /** Buyer note left at checkout, for the buyer detail view. */
  buyerNote: string | null;
};


/**
 * MANUAL_QR: the buyer says they paid the personal collection QR. Marks the
 * order as awaiting merchant confirmation (idempotent) and logs it so the
 * admin backend can surface it. Delivery still requires the merchant to
 * confirm receipt via the replenish/confirm path.
 */
export async function claimOrderPaid(database: D1Database, orderNo: string, ownerUserId: string | null, email?: string): Promise<{ orderNo: string; buyerClaimedPaidAt: Date }> {
  const normalizedOrderNo = orderNo.trim();
  const access = orderAccessCondition(ownerUserId, email);
  if (!normalizedOrderNo) fail("ORDER_NOT_FOUND");
  const db = createDrizzleDb(database);
  const selectOrder = () => db
    .select({ id: order.id, orderNo: order.orderNo, status: order.status, paymentStatus: order.paymentStatus, paymentProvider: order.paymentProvider, buyerClaimedPaidAt: order.buyerClaimedPaidAt })
    .from(order)
    .where(and(eq(order.orderNo, normalizedOrderNo), access))
    .limit(1);
  const [record] = await selectOrder();
  if (!record) fail("ORDER_NOT_FOUND");
  if (record.paymentProvider !== "MANUAL_QR") fail("ORDER_NOT_PAYABLE");
  // State first, idempotency second: a claim on a closed/paid order is not
  // a success just because an earlier claim timestamp exists.
  if (record.status !== "PENDING" || record.paymentStatus !== "UNPAID") fail("ORDER_NOT_PAYABLE");
  if (record.buyerClaimedPaidAt) return { orderNo: record.orderNo, buyerClaimedPaidAt: record.buyerClaimedPaidAt };
  const now = Date.now();
  // Claim transition and the merchant push event land in one batch: the
  // CLAIMED orderEvent is only inserted when this call actually flips
  // buyerClaimedPaidAt, so retries/races never enqueue duplicates and a
  // lost race never enqueues at all. The event is dispatched by the
  // scheduled order-event worker; with no push channel configured it is
  // SKIPPED there, not an error here.
  const results = await database.batch([
    database.prepare("UPDATE `order` SET buyerClaimedPaidAt = ?, updatedAt = ? WHERE id = ? AND status = 'PENDING' AND paymentStatus = 'UNPAID' AND buyerClaimedPaidAt IS NULL").bind(now, now, record.id),
    database.prepare("INSERT INTO orderEvent (eventKey, orderId, scene, status, attemptCount, availableAt, createdAt, updatedAt) SELECT 'order-claimed-paid:' || id, id, 'CLAIMED', 'PENDING', 0, ?, ?, ? FROM `order` WHERE id = ? AND buyerClaimedPaidAt = ? ON CONFLICT(eventKey) DO NOTHING").bind(now, now, now, record.id, now),
  ]);
  if (results[0]?.meta.changes !== 1) {
    // Lost a race (concurrent claim, merchant confirm, auto-close):
    // report the current state instead of fabricating a claim time.
    const [current] = await selectOrder();
    if (current?.status === "PENDING" && current.paymentStatus === "UNPAID" && current.buyerClaimedPaidAt) {
      return { orderNo: current.orderNo, buyerClaimedPaidAt: current.buyerClaimedPaidAt };
    }
    fail("ORDER_NOT_PAYABLE");
  }
  await new PaymentLogService(database).writeBestEffort({ orderId: record.id, provider: "MANUAL_QR", orderNo: record.orderNo, eventType: "BUYER_CLAIMED_PAID", verifyStatus: "PENDING", message: "买家已点击「我已付款」，等待商家确认到账", payload: { shortCode: manualQrShortCode(record.orderNo) } });
  return { orderNo: record.orderNo, buyerClaimedPaidAt: new Date(now) };
}

export async function getOrderForQuery(database: D1Database, orderNo: string, ownerUserId: string | null, email?: string): Promise<QueriedOrder | null> {
  const normalizedOrderNo = orderNo.trim();
  if (!normalizedOrderNo) return null;
  const db = createDrizzleDb(database);
  const fields = { id: order.id, orderNo: order.orderNo, status: order.status, paymentStatus: order.paymentStatus, deliveryStatus: order.deliveryStatus, paymentProvider: order.paymentProvider, paymentChannel: order.paymentChannel, productName: order.productNameSnapshot, productSkuName: order.productSkuNameSnapshot, quantity: order.quantity, amount: order.amount, currency: order.currency, baseAmount: order.baseAmount, exchangeRate: order.exchangeRate, createdAt: order.createdAt, buyerClaimedPaidAt: order.buyerClaimedPaidAt, cancelledAt: order.cancelledAt, contactType: order.contactType, contactValue: order.contactValue, buyerNote: order.buyerNote };
  // Buyers only ever see the 6-character order code big on the payment
  // page, so that code alone must find the order — logged in or not, no
  // email needed. The telefunc layer rate-limits short-code lookups much
  // tighter than full-order-number polling to keep guessing impractical.
  // Suffix collisions across orders are vanishingly rare; if one ever
  // happens the most recent order wins.
  // Buyer visibility window: orders older than 30 days look exactly like
  // a wrong code (null), while the admin backend still sees everything.
  const [record] = isOrderShortCode(normalizedOrderNo)
    ? await db.select(fields).from(order)
        .where(and(sql`upper(substr(${order.orderNo}, -6)) = ${normalizeOrderShortCode(normalizedOrderNo)}`, buyerVisibleOrderCondition()))
        .orderBy(desc(order.createdAt), desc(order.id)).limit(1)
    : await db.select(fields).from(order)
        .where(and(eq(order.orderNo, normalizedOrderNo), orderAccessCondition(ownerUserId, email), buyerVisibleOrderCondition())).limit(1);
  if (!record) return null;
  const currency = isCurrencyCode(record.currency) ? record.currency : BASE_CURRENCY;
  const deliveries = await db.select({ contentSnapshot: orderDelivery.contentSnapshot }).from(orderDelivery).where(and(eq(orderDelivery.orderId, record.id), eq(orderDelivery.status, "SUCCESS"))).orderBy(asc(orderDelivery.id));
  return {
    orderNo: record.orderNo,
    status: record.status,
    paymentStatus: record.paymentStatus,
    deliveryStatus: record.deliveryStatus,
    paymentProvider: record.paymentProvider,
    paymentChannel: record.paymentChannel,
    productName: record.productName,
    skuName: record.productSkuName?.trim() || null,
    quantity: record.quantity,
    amount: formatMinor(record.amount, currency),
    currency,
    baseAmount: formatMinor(record.baseAmount, BASE_CURRENCY),
    exchangeRate: record.exchangeRate,
    createdAt: record.createdAt,
    payableAmount: record.amount,
    shortCode: manualQrShortCode(record.orderNo),
    buyerClaimedPaidAt: record.buyerClaimedPaidAt,
    cancelledAt: record.cancelledAt,
    contactType: record.contactType,
    // Internal placeholder emails are never stored on orders; guard anyway
    // so the account.local domain can never surface in the buyer view.
    contactValue: record.contactValue && !isUsernamePlaceholderEmail(record.contactValue) ? record.contactValue : null,
    buyerNote: record.buyerNote,
    deliveries: deliveries.flatMap((item) => {
      if (!item.contentSnapshot) return [];
      try {
        const parsed = JSON.parse(item.contentSnapshot) as unknown;
        return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [item.contentSnapshot];
      } catch {
        return [item.contentSnapshot];
      }
    }),
  };
}

export type OrderCloseMaintenanceResult = { scanned: number; closed: number };

export async function closeExpiredPendingOrders(database: D1Database, cutoff: Date, limit = 100, closeableAlipayOrderIds: readonly number[] = []): Promise<OrderCloseMaintenanceResult> {
  const db = createDrizzleDb(database);
  const records = await db.select({ id: order.id }).from(order).where(and(
    eq(order.status, "PENDING"),
    eq(order.paymentStatus, "UNPAID"),
    lt(order.createdAt, cutoff),
    or(sql`${order.paymentProvider} != 'ALIPAY'`, closeableAlipayOrderIds.length ? inArray(order.id, closeableAlipayOrderIds) : sql`0 = 1`),
    // MANUAL_QR buyers who tapped "I have paid" may have already sent real
    // money; give the merchant 24h from the claim to confirm before closing.
    or(
      sql`${order.paymentProvider} != 'MANUAL_QR'`,
      isNull(order.buyerClaimedPaidAt),
      lt(order.buyerClaimedPaidAt, new Date(cutoff.getTime() - (24 * 60 - 5) * 60 * 1000)),
    ),
  )).orderBy(asc(order.createdAt), asc(order.id)).limit(limit);
  let closed = 0;
  for (const record of records) if ((await closePendingOrder(database, record.id)).closed) closed += 1;
  return { scanned: records.length, closed };
}

export type OrderCloseReason = { eventType?: string; message?: string; buyerCancelled?: boolean };

export async function closePendingOrder(database: D1Database, orderId: number, reason: OrderCloseReason = {}): Promise<{ closed: boolean }> {
  const db = createDrizzleDb(database);
  const [record] = await db.select({ orderNo: order.orderNo, productId: order.productId, productSkuId: order.productSkuId, quantity: order.quantity, paymentProvider: order.paymentProvider, discountCodeId: order.discountCodeId, physicalStockReserved: order.physicalStockReserved }).from(order).where(eq(order.id, orderId)).limit(1);
  if (!record) fail("ORDER_NOT_FOUND");
  const now = Date.now();
  // Buyer self-cancel must never race a just-tapped "我已付款": every guard
  // below also requires no payment claim, so stock is only released when the
  // order really closes (and the PENDING->CLOSED transition makes repeat
  // cancels / timeout closes release stock exactly once).
  const claimGuard = reason.buyerCancelled ? " AND buyerClaimedPaidAt IS NULL" : "";
  const statements: D1PreparedStatement[] = [];
  // Release cards reserved at checkout in the same batch; the EXISTS guard
  // (plus the PENDING->CLOSED transition below) makes release exactly-once
  // across buyer cancel, timeout close and admin close.
  statements.push(database.prepare(`UPDATE card SET status = 'UNUSED', orderId = NULL, updatedAt = ? WHERE orderId = ? AND status = 'RESERVED' AND EXISTS (SELECT 1 FROM \`order\` WHERE id = ? AND status = 'PENDING' AND paymentStatus = 'UNPAID'${claimGuard})`).bind(now, orderId, orderId));
  if (record.physicalStockReserved && record.productSkuId !== null) statements.push(database.prepare(`UPDATE productSku SET physicalStock = physicalStock + ?, updatedAt = ? WHERE id = ? AND EXISTS (SELECT 1 FROM \`order\` WHERE id = ? AND status = 'PENDING' AND paymentStatus = 'UNPAID' AND physicalStockReserved = 1${claimGuard})`).bind(record.quantity, now, record.productSkuId, orderId));
  if (record.discountCodeId !== null) statements.push(database.prepare(`UPDATE discountCode SET reservedCount = CASE WHEN reservedCount > 0 THEN reservedCount - 1 ELSE 0 END, updatedAt = ? WHERE id = ? AND EXISTS (SELECT 1 FROM \`order\` WHERE id = ? AND status = 'PENDING' AND paymentStatus = 'UNPAID'${claimGuard})`).bind(now, record.discountCodeId, orderId));
  const orderUpdateIndex = statements.length;
  statements.push(
    database.prepare(`UPDATE \`order\` SET status = 'CLOSED', physicalStockReserved = 0, closedAt = ?, updatedAt = ?${reason.buyerCancelled ? ", cancelledAt = ?" : ""} WHERE id = ? AND status = 'PENDING' AND paymentStatus = 'UNPAID'${claimGuard}`).bind(...(reason.buyerCancelled ? [now, now, now, orderId] : [now, now, orderId])),
    database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
  );
  try {
    const results = await database.batch(statements);
    if (results[orderUpdateIndex]?.meta.changes !== 1) return { closed: false };
  } catch {
    return { closed: false };
  }
  await new PaymentLogService(database).writeBestEffort({ orderId, provider: record.paymentProvider as PaymentProviderKind, orderNo: record.orderNo, eventType: reason.eventType ?? "AUTO_CLOSE", verifyStatus: "PENDING", message: reason.message ?? "订单超时未支付，已自动关闭（5分钟）", payload: {} });
  return { closed: true };
}

/**
 * Buyer self-cancels an unpaid order from the checkout page. Only orders
 * that are still PENDING/UNPAID with no "我已付款" claim can be cancelled;
 * claimed orders may have real money in flight and must go through support.
 * Idempotent: cancelling an already buyer-cancelled order succeeds again
 * without releasing stock twice. Access uses the same condition as order
 * lookup, so nobody can cancel someone else's order.
 */
export async function cancelOrderByBuyer(database: D1Database, orderNo: string, ownerUserId: string | null, email?: string): Promise<{ orderNo: string; cancelledAt: Date }> {
  const normalizedOrderNo = orderNo.trim();
  if (!normalizedOrderNo) fail("ORDER_NOT_FOUND");
  const access = orderAccessCondition(ownerUserId, email);
  const db = createDrizzleDb(database);
  const selectOrder = () => db
    .select({ id: order.id, orderNo: order.orderNo, status: order.status, paymentStatus: order.paymentStatus, buyerClaimedPaidAt: order.buyerClaimedPaidAt, cancelledAt: order.cancelledAt })
    .from(order)
    .where(and(eq(order.orderNo, normalizedOrderNo), access))
    .limit(1);
  const [record] = await selectOrder();
  if (!record) fail("ORDER_NOT_FOUND");
  if (record.status === "CLOSED" && record.cancelledAt) return { orderNo: record.orderNo, cancelledAt: record.cancelledAt };
  if (record.buyerClaimedPaidAt) fail("ORDER_CLAIMED_PAID_CANNOT_CANCEL");
  if (!canBuyerCancelOrder(record)) fail("ORDER_NOT_CANCELLABLE");
  const result = await closePendingOrder(database, record.id, {
    buyerCancelled: true,
    eventType: "BUYER_CANCELLED",
    message: "买家取消了未付款订单，库存已释放",
  });
  if (!result.closed) {
    // Lost a race (claim tapped, payment confirmed, or timeout close):
    // report the current state instead of pretending the cancel worked.
    const [current] = await selectOrder();
    if (current?.status === "CLOSED" && current.cancelledAt) return { orderNo: current.orderNo, cancelledAt: current.cancelledAt };
    if (current?.buyerClaimedPaidAt) fail("ORDER_CLAIMED_PAID_CANNOT_CANCEL");
    fail("ORDER_NOT_CANCELLABLE");
  }
  invalidatePublicCatalogCache();
  const [cancelled] = await selectOrder();
  return { orderNo: record.orderNo, cancelledAt: cancelled?.cancelledAt ?? new Date() };
}
