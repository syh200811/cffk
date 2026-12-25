import { telefuncAction } from "@/server/telefunc-action";
import { and, asc, count, desc, eq, gte, isNotNull, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { order, orderDelivery, paymentLog, supplierOrder } from "@/database/drizzle/schema";
import { appError } from "@/lib/app-error";
import { formatCnyMinor, formatMinor, isCurrencyCode } from "@/lib/money";
import { parseCustomFieldSnapshot } from "@/lib/custom-fields";
import { dateBoundaryInTimezone } from "@/lib/site-timezone";
import { notifyOrderEmailEvents } from "@/server/email/order-events";
import { getSiteSettings } from "@/server/site/public-settings";
import { requireAdmin } from "@/server/telefunc-context";
import type { AddressSnapshot } from "@/server/payment/types";
import { closePendingOrder, deliverPaidOrder } from "./service";
import { manualQrShortCode } from "@/lib/manual-qr";
import { displayContactValue, isUsernamePlaceholderEmail } from "@/lib/username-account";
import { deleteClosedOrders } from "./delete";
import { getTodayPaidAmount } from "@/server/dashboard/metrics";
import { PaymentFlowService } from "@/server/payment/flow-service";
import { paymentRepository } from "@/server/payment/repository";
import { createSupplierOrder } from "@/server/supplier/purchase";
import { processSupplierOrder } from "@/server/supplier/process";

type OrderStatus = "PENDING" | "PAID" | "DELIVERED" | "CLOSED" | "FAILED";
type DeliveryStatus = "NOT_DELIVERED" | "DELIVERING" | "DELIVERED" | "FAILED";

function parseAddressSnapshot(value: string | null): AddressSnapshot | null {
  if (!value) return null;
  try {
    const snapshot = JSON.parse(value) as Partial<AddressSnapshot>;
    const fields: Array<keyof Omit<AddressSnapshot, "version" | "postalCode">> = ["recipientName", "phone", "country", "province", "city", "district", "addressLine"];
    if (snapshot.version !== 1 || fields.some((field) => typeof snapshot[field] !== "string")) return null;
    if (snapshot.postalCode !== null && typeof snapshot.postalCode !== "string") return null;
    return snapshot as AddressSnapshot;
  } catch {
    return null;
  }
}

/**
 * Order-number search: a 6-character query is the short code from the
 * payment remark, so it must match the orderNo suffix exactly (a substring
 * match could surface the wrong order). Longer queries stay substring.
 * LIKE wildcards in the input are escaped either way.
 */
export function orderNoSearchCondition(rawQuery: string) {
  const query = rawQuery.trim();
  const escaped = query.replace(/[\\%_]/g, (char) => `\\${char}`);
  const pattern = /^[A-Za-z0-9]{6}$/.test(query) ? `%${escaped}` : `%${escaped}%`;
  return sql`${order.orderNo} LIKE ${pattern} ESCAPE '\\'`;
}

async function internalOnGetAdminOrders(input?: { query?: string; status?: OrderStatus; deliveryStatus?: DeliveryStatus; startDate?: string; endDate?: string; page?: number; pageSize?: number; awaitingConfirmation?: boolean; awaitingDelivery?: boolean; todo?: boolean; includeTodayPaidAmount?: boolean }) {
  const { database, db } = requireAdmin();
  const page = Math.max(1, Math.floor(input?.page ?? 1));
  const pageSize = Math.min(100, Math.max(10, Math.floor(input?.pageSize ?? 20)));
  const conditions = [];
  if (input?.query?.trim()) conditions.push(orderNoSearchCondition(input.query));
  if (input?.status) conditions.push(eq(order.status, input.status));
  // MANUAL_QR orders whose buyer tapped "I have paid" and that still wait
  // for the merchant to confirm receipt.
  if (input?.awaitingConfirmation) conditions.push(eq(order.paymentProvider, "MANUAL_QR"), eq(order.status, "PENDING"), eq(order.paymentStatus, "UNPAID"), isNotNull(order.buyerClaimedPaidAt));
  // 待发货：已确认到账、还没把东西发给买家（手动发货进货转卖的主流程）。
  if (input?.awaitingDelivery) conditions.push(eq(order.paymentStatus, "PAID"), or(eq(order.deliveryStatus, "NOT_DELIVERED"), eq(order.deliveryStatus, "FAILED")));
  // 待办：待确认到账 + 待发货，首页徽标点进来不漏单。
  if (input?.todo) conditions.push(or(
    and(eq(order.paymentProvider, "MANUAL_QR"), eq(order.status, "PENDING"), eq(order.paymentStatus, "UNPAID"), isNotNull(order.buyerClaimedPaidAt)),
    and(eq(order.paymentStatus, "PAID"), or(eq(order.deliveryStatus, "NOT_DELIVERED"), eq(order.deliveryStatus, "FAILED"))),
  ));
  if (input?.deliveryStatus) conditions.push(eq(order.deliveryStatus, input.deliveryStatus));
  if (input?.startDate || input?.endDate) {
    const timezone = (await getSiteSettings(database)).timezone;
    if (input.startDate) conditions.push(gte(order.createdAt, dateBoundaryInTimezone(input.startDate, timezone)));
    if (input.endDate) conditions.push(lt(order.createdAt, dateBoundaryInTimezone(input.endDate, timezone, true)));
  }
  const where = conditions.length ? and(...conditions) : undefined;
  const [orders, totalRows] = await Promise.all([
    // Todo first: awaiting payment confirmation, then awaiting delivery,
    // then everything else; newest first within each bucket. (Sorting by
    // buyerClaimedPaidAt alone pinned long-delivered claimed orders on top
    // forever.)
    db.select({ id: order.id, orderNo: order.orderNo, productName: order.productNameSnapshot, skuName: order.productSkuNameSnapshot, quantity: order.quantity, amount: order.amount, currency: order.currency, contactType: order.contactType, contactValue: order.contactValue, paymentProvider: order.paymentProvider, paymentProviderNameSnapshot: order.paymentProviderNameSnapshot, paymentChannel: order.paymentChannel, status: order.status, paymentStatus: order.paymentStatus, deliveryType: order.deliveryTypeSnapshot, deliveryStatus: order.deliveryStatus, createdAt: order.createdAt, paidAt: order.paidAt, deliveredAt: order.deliveredAt, buyerClaimedPaidAt: order.buyerClaimedPaidAt, cancelledAt: order.cancelledAt }).from(order).where(where).orderBy(
      sql`case
        when ${order.paymentProvider} = 'MANUAL_QR' and ${order.status} = 'PENDING' and ${order.paymentStatus} = 'UNPAID' and ${order.buyerClaimedPaidAt} is not null then 0
        when ${order.paymentStatus} = 'PAID' and ${order.deliveryStatus} in ('NOT_DELIVERED', 'FAILED') then 1
        else 2 end`,
      desc(order.createdAt),
      desc(order.id),
    ).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ value: count() }).from(order).where(where),
  ]);
  const todayPaidAmount = input?.includeTodayPaidAmount ? await getTodayPaidAmount(database) : undefined;
  return { ...(todayPaidAmount !== undefined ? { todayPaidAmount } : {}), orders: orders.map((record) => ({ ...record, contactType: record.contactValue && isUsernamePlaceholderEmail(record.contactValue) ? "账号" : record.contactType, contactValue: displayContactValue(record.contactValue), skuName: record.skuName?.trim() || null, amount: formatMinor(record.amount, isCurrencyCode(record.currency) ? record.currency : "CNY"), shortCode: manualQrShortCode(record.orderNo), awaitingConfirmation: record.paymentProvider === "MANUAL_QR" && record.status === "PENDING" && record.paymentStatus === "UNPAID" && record.buyerClaimedPaidAt !== null, awaitingDelivery: record.paymentStatus === "PAID" && (record.deliveryStatus === "NOT_DELIVERED" || record.deliveryStatus === "FAILED") })), total: totalRows[0]?.value ?? 0, page, pageSize };
}

async function internalOnGetAdminOrderDetail(input: { orderId: number }) {
  const { db } = requireAdmin();
  const [record] = await db.select().from(order).where(eq(order.id, input.orderId)).limit(1);
  if (!record) appError("ORDER_NOT_FOUND");
  const [deliveries, payments] = await Promise.all([
    db.select().from(orderDelivery).where(eq(orderDelivery.orderId, record.id)).orderBy(desc(orderDelivery.createdAt)),
    db.select({ id: paymentLog.id, eventType: paymentLog.eventType, verifyStatus: paymentLog.verifyStatus, message: paymentLog.message, createdAt: paymentLog.createdAt }).from(paymentLog).where(eq(paymentLog.orderId, record.id)).orderBy(desc(paymentLog.createdAt)),
  ]);
  const { addressSnapshotJson, customFieldsJson, ...orderRecord } = record;
  const currency = isCurrencyCode(record.currency) ? record.currency : "CNY";
  return { order: { ...orderRecord, contactType: record.contactValue && isUsernamePlaceholderEmail(record.contactValue) ? "账号" : record.contactType, contactValue: displayContactValue(record.contactValue), contactEmailNormalized: record.contactEmailNormalized && isUsernamePlaceholderEmail(record.contactEmailNormalized) ? null : record.contactEmailNormalized, amount: formatMinor(record.amount, currency), baseAmount: formatCnyMinor(record.baseAmount), shortCode: manualQrShortCode(record.orderNo), addressSnapshot: parseAddressSnapshot(addressSnapshotJson), customFields: parseCustomFieldSnapshot(customFieldsJson) }, deliveries, payments };
}

async function internalOnCloseAdminOrder(input: { orderId: number }) {
  const { database, db } = requireAdmin();
  await closePendingOrder(database, input.orderId, { eventType: "MANUAL_CLOSE", message: "管理员手动关闭订单，库存与优惠券已释放" });
  const [record] = await db.select({ id: order.id, status: order.status }).from(order).where(eq(order.id, input.orderId)).limit(1);
  if (!record) appError("ORDER_NOT_FOUND");
  if (record.status !== "CLOSED") appError("ORDER_CANNOT_CLOSE");
  return record;
}

function normalizeOrderIds(value: unknown) {
  if (!Array.isArray(value)) appError("ORDER_ID_INVALID");
  const ids = [...new Set(value.filter((id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0))];
  if (!ids.length || ids.length > 200) appError("ORDER_ID_INVALID");
  return ids;
}

async function internalOnDeleteClosedAdminOrders(input: { orderIds: number[] }) {
  const { database } = requireAdmin();
  const orderIds = normalizeOrderIds(input?.orderIds);
  const deleted = await deleteClosedOrders(database, orderIds);
  return { deleted, skipped: orderIds.length - deleted };
}

async function internalOnDeleteAllClosedAdminOrders(input?: { query?: string; deliveryStatus?: DeliveryStatus; startDate?: string; endDate?: string }) {
  const { database, db } = requireAdmin();
  const conditions = [eq(order.status, "CLOSED"), ne(order.paymentStatus, "PAID")];
  if (input?.query?.trim()) conditions.push(orderNoSearchCondition(input.query));
  if (input?.deliveryStatus) conditions.push(eq(order.deliveryStatus, input.deliveryStatus));
  if (input?.startDate || input?.endDate) {
    const timezone = (await getSiteSettings(database)).timezone;
    if (input.startDate) conditions.push(gte(order.createdAt, dateBoundaryInTimezone(input.startDate, timezone)));
    if (input.endDate) conditions.push(lt(order.createdAt, dateBoundaryInTimezone(input.endDate, timezone, true)));
  }
  // Fetch one extra row so the client can tell "exactly 2000" apart from
  // "more than 2000, click again to continue".
  const rows = await db.select({ id: order.id }).from(order).where(and(...conditions)).limit(2001);
  const batch = rows.slice(0, 2000);
  const deleted = await deleteClosedOrders(database, batch.map((row) => row.id));
  return { deleted, matched: batch.length, hasMore: rows.length > 2000 };
}

const CLOSE_ORDER_BATCH_SIZE = 50;

async function internalOnCloseAllPendingAdminOrders(input?: { query?: string; deliveryStatus?: DeliveryStatus; startDate?: string; endDate?: string }) {
  const { database, db } = requireAdmin();
  // Never batch-close orders whose buyer already claimed payment: money may
  // be in flight and those wait for the merchant to confirm receipt. The
  // merchant can still close one manually after checking the收款记录.
  const conditions = [eq(order.status, "PENDING"), eq(order.paymentStatus, "UNPAID"), isNull(order.buyerClaimedPaidAt)];
  if (input?.query?.trim()) conditions.push(orderNoSearchCondition(input.query));
  if (input?.deliveryStatus) conditions.push(eq(order.deliveryStatus, input.deliveryStatus));
  if (input?.startDate || input?.endDate) {
    const timezone = (await getSiteSettings(database)).timezone;
    if (input.startDate) conditions.push(gte(order.createdAt, dateBoundaryInTimezone(input.startDate, timezone)));
    if (input.endDate) conditions.push(lt(order.createdAt, dateBoundaryInTimezone(input.endDate, timezone, true)));
  }
  const rows = await db.select({ id: order.id }).from(order).where(and(...conditions)).orderBy(asc(order.createdAt)).limit(CLOSE_ORDER_BATCH_SIZE);
  let closed = 0;
  for (const row of rows) {
    try {
      if ((await closePendingOrder(database, row.id, { eventType: "MANUAL_CLOSE", message: "管理员批量关闭待支付订单" })).closed) closed += 1;
    } catch {
      // A concurrent payment or deletion can make one order uncloseable; keep processing the rest.
    }
  }
  return { closed, scanned: rows.length };
}

async function internalOnReplenishAdminOrder(input: { orderId: number }) {
  const { database, runtime, db } = requireAdmin();
  if (!input || typeof input !== "object" || !Number.isInteger(input.orderId) || input.orderId <= 0) appError("ORDER_ID_INVALID");
  const [record] = await db.select({ id: order.id, orderNo: order.orderNo, status: order.status, paymentStatus: order.paymentStatus }).from(order).where(eq(order.id, input.orderId)).limit(1);
  if (!record) appError("ORDER_NOT_FOUND");
  if (record.status !== "PENDING" || record.paymentStatus !== "UNPAID") appError("ORDER_NOT_PAYABLE");
  const attempt = await paymentRepository(database).latestAttempt(record.id);
  const outcome = await new PaymentFlowService(database, runtime).confirm(record.orderNo, "ADMIN_MANUAL", undefined, attempt?.id);
  if (outcome === "NOT_PAYABLE") appError("ORDER_NOT_PAYABLE");
  if (outcome === "PAYMENT_EXCEPTION") appError("ORDER_PAYMENT_EXCEPTION");
  return { id: record.id, outcome };
}

async function internalOnRetryAutomaticDelivery(input: { orderId: number }) {
  const { database, runtime, db } = requireAdmin();
  const [snapshot] = await db.select({ fulfillmentSource: order.fulfillmentSourceSnapshot }).from(order).where(eq(order.id, input.orderId)).limit(1);
  if (!snapshot) appError("ORDER_NOT_FOUND");
  if (snapshot.fulfillmentSource === "SUPPLIER") {
    const supplierTask = await createSupplierOrder(database, input.orderId);
    if (!supplierTask?.id) appError("SUPPLIER_ORDER_CREATE_FAILED");
    if (!["supplied", "refunded"].includes(supplierTask.state)) {
      const now = new Date();
      const updated = await db.update(supplierOrder)
        .set({ nextRetryAt: now, updatedAt: now })
        .where(and(eq(supplierOrder.id, supplierTask.id), notInArray(supplierOrder.state, ["supplied", "refunded"]), or(isNull(supplierOrder.leaseUntil), lte(supplierOrder.leaseUntil, now))))
        .returning({ id: supplierOrder.id });
      if (!updated.length) {
        const [current] = await db.select({ state: supplierOrder.state }).from(supplierOrder).where(eq(supplierOrder.id, supplierTask.id)).limit(1);
        if (current && !["supplied", "refunded"].includes(current.state)) appError("SUPPLIER_ORDER_BUSY");
      }
    }
    const result = await processSupplierOrder(database, supplierTask.id, runtime);
    if (result.status !== "supplied") appError("ORDER_DELIVERY_NOT_COMPLETED");
  } else {
    await deliverPaidOrder(database, input.orderId);
  }
  await notifyOrderEmailEvents(database, runtime);
  const [record] = await db.select({ id: order.id, deliveryStatus: order.deliveryStatus }).from(order).where(eq(order.id, input.orderId)).limit(1);
  if (!record) appError("ORDER_NOT_FOUND");
  if (record.deliveryStatus !== "DELIVERED") appError("ORDER_DELIVERY_NOT_COMPLETED");
  return record;
}

async function internalOnRecordManualDelivery(input: { orderId: number; content: string; failed?: boolean }) {
  const { database, runtime, db } = requireAdmin();
  const content = input.content.trim();
  if (!content) appError("DELIVERY_CONTENT_REQUIRED");
  const [record] = await db.select({ id: order.id, orderNo: order.orderNo, paymentStatus: order.paymentStatus, deliveryStatus: order.deliveryStatus, fulfillmentSource: order.fulfillmentSourceSnapshot, deliveryType: order.deliveryTypeSnapshot }).from(order).where(eq(order.id, input.orderId)).limit(1);
  if (!record) appError("ORDER_NOT_FOUND");
  if (record.paymentStatus !== "PAID") appError("ORDER_NOT_PAID");
  if (record.fulfillmentSource !== "LOCAL" || (record.deliveryType !== "MANUAL" && record.deliveryType !== "EXPRESS")) appError("ORDER_DELIVERY_TYPE_INVALID");
  if (record.deliveryStatus === "DELIVERED") appError("ORDER_ALREADY_DELIVERED");

  const token = crypto.randomUUID();
  const now = Date.now();
  const claimed = await database.prepare("UPDATE `order` SET deliveryStatus = 'DELIVERING', deliveryToken = ?, deliveryLeaseUntil = ?, updatedAt = ? WHERE id = ? AND paymentStatus = 'PAID' AND fulfillmentSourceSnapshot = 'LOCAL' AND deliveryTypeSnapshot IN ('MANUAL', 'EXPRESS') AND (deliveryStatus IN ('NOT_DELIVERED', 'FAILED') OR (deliveryStatus = 'DELIVERING' AND deliveryLeaseUntil < ?))").bind(token, now + 5 * 60 * 1000, now, record.id, now).run();
  if (claimed.meta.changes !== 1) appError("ORDER_DELIVERY_IN_PROGRESS");
  const deliveryType = record.deliveryType;
  const scene = input.failed ? "DELIVERY_FAILED" : "DELIVERY_SUCCESS";
  const eventKey = `manual-${input.failed ? "failed" : "success"}:${token}`;
  const statements = input.failed
    ? [
        database.prepare("INSERT INTO orderDelivery (orderId, deliveryType, attemptToken, contentSnapshot, errorCode, status, createdAt) VALUES (?, ?, ?, NULL, ?, 'FAILED', ?)").bind(record.id, deliveryType, token, content, now),
        database.prepare("UPDATE `order` SET status = 'FAILED', deliveryStatus = 'FAILED', deliveryToken = NULL, deliveryLeaseUntil = NULL, updatedAt = ? WHERE id = ? AND deliveryStatus = 'DELIVERING' AND deliveryToken = ?").bind(now, record.id, token),
        database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
        database.prepare("INSERT INTO orderEvent (eventKey, orderId, scene, errorMessage, status, attemptCount, availableAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, 'PENDING', 0, ?, ?, ?)").bind(eventKey, record.id, scene, content, now, now, now),
      ]
    : [
        database.prepare("INSERT INTO orderDelivery (orderId, deliveryType, attemptToken, contentSnapshot, errorCode, status, createdAt) VALUES (?, ?, ?, ?, NULL, 'SUCCESS', ?)").bind(record.id, deliveryType, token, JSON.stringify([content]), now),
        database.prepare("UPDATE `order` SET status = 'DELIVERED', deliveryStatus = 'DELIVERED', deliveryToken = NULL, deliveryLeaseUntil = NULL, deliveredAt = ?, updatedAt = ? WHERE id = ? AND deliveryStatus = 'DELIVERING' AND deliveryToken = ?").bind(now, now, record.id, token),
        database.prepare("INSERT INTO transactionGuard (id, value) VALUES (1, changes()) ON CONFLICT(id) DO UPDATE SET value = excluded.value"),
        database.prepare("INSERT INTO orderEvent (eventKey, orderId, scene, status, attemptCount, availableAt, createdAt, updatedAt) VALUES (?, ?, ?, 'PENDING', 0, ?, ?, ?)").bind(eventKey, record.id, scene, now, now, now),
      ];
  try {
    await database.batch(statements);
  } catch {
    appError("ORDER_DELIVERY_IN_PROGRESS");
  }
  await notifyOrderEmailEvents(database, runtime);
  return { ...record, deliveryStatus: input.failed ? "FAILED" as const : "DELIVERED" as const };
}

export const onGetAdminOrders = telefuncAction(internalOnGetAdminOrders);
export const onGetAdminOrderDetail = telefuncAction(internalOnGetAdminOrderDetail);
export const onCloseAdminOrder = telefuncAction(internalOnCloseAdminOrder);
export const onDeleteClosedAdminOrders = telefuncAction(internalOnDeleteClosedAdminOrders);
export const onDeleteAllClosedAdminOrders = telefuncAction(internalOnDeleteAllClosedAdminOrders);
export const onCloseAllPendingAdminOrders = telefuncAction(internalOnCloseAllPendingAdminOrders);
export const onReplenishAdminOrder = telefuncAction(internalOnReplenishAdminOrder);
export const onRetryAutomaticDelivery = telefuncAction(internalOnRetryAutomaticDelivery);
export const onRecordManualDelivery = telefuncAction(internalOnRecordManualDelivery);
