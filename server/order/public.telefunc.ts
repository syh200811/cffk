import { and, desc, eq } from "drizzle-orm";
import { getContext } from "telefunc";
import { createDrizzleDb } from "@/database/drizzle";
import { order } from "@/database/drizzle/schema";
import { appError } from "@/lib/app-error";
import { formatMinor, isCurrencyCode } from "@/lib/money";
import { PaymentFlowService } from "@/server/payment/flow-service";
import { enforceOrderRequestRateLimit } from "@/server/order/rate-limit";
import { isOrderShortCode } from "@/lib/manual-qr";
import { cancelOrderByBuyer, claimOrderPaid } from "@/server/order/service";
import { buyerVisibleOrderCondition } from "@/server/order/retention";
import { waitForOrderChange } from "@/server/order/long-poll";
import { telefuncAction } from "@/server/telefunc-action";
import { requireUser, type TelefuncContext } from "@/server/telefunc-context";


export type PublicOrder = NonNullable<Awaited<ReturnType<PaymentFlowService["query"]>>>;

export type AccountOrderSummary = {
  orderNo: string;
  productName: string;
  skuName: string | null;
  amount: string;
  currency: string;
  status: PublicOrder["status"];
  paymentStatus: PublicOrder["paymentStatus"];
  deliveryStatus: PublicOrder["deliveryStatus"];
  createdAt: Date;
};

export type AccountOrderList = {
  orders: AccountOrderSummary[];
  truncated: boolean;
};

async function internalOnListAccountOrders(): Promise<AccountOrderList> {
  const { database, user } = requireUser();
  const records = await createDrizzleDb(database).select({
    orderNo: order.orderNo,
    productName: order.productNameSnapshot,
    skuName: order.productSkuNameSnapshot,
    amount: order.amount,
    currency: order.currency,
    status: order.status,
    paymentStatus: order.paymentStatus,
    deliveryStatus: order.deliveryStatus,
    createdAt: order.createdAt,
  }).from(order)
    .where(and(eq(order.ownerUserId, user.id), buyerVisibleOrderCondition()))
    .orderBy(desc(order.createdAt), desc(order.id))
    .limit(51);

  return {
    orders: records.slice(0, 50).map(record => ({
      ...record,
      skuName: record.skuName?.trim() || null,
      amount: formatMinor(record.amount, isCurrencyCode(record.currency) ? record.currency : "CNY"),
    })),
    truncated: records.length > 50,
  };
}

async function internalOnResumeOrderPayment(input: {
  orderNo: string;
  email?: string;
}) {
  const context = getContext<TelefuncContext>();
  if (!context.env?.DB) appError("DATABASE_UNAVAILABLE");
  const userId = context.user?.id ?? null;
  await enforceOrderRequestRateLimit(context.env.DB, {
    action: "RESUME",
    userId,
    clientIp: context.clientIp,
  });

  return new PaymentFlowService(context.env.DB, context.env).resume(input.orderNo, userId, input.email, context.locale, context.clientIp);
}

async function internalOnQueryOrder(input: {
  orderNo: string;
  email?: string;
}): Promise<PublicOrder | null> {
  const context = getContext<TelefuncContext>();
  if (!context.env?.DB) appError("DATABASE_UNAVAILABLE");
  const userId = context.user?.id ?? null;
  await enforceOrderRequestRateLimit(context.env.DB, {
    action: isOrderShortCode(input.orderNo) ? "QUERY_SHORT_CODE" : "QUERY",
    userId,
    clientIp: context.clientIp,
  });

  const waitUntil = typeof context.ctx?.waitUntil === "function"
    ? (promise: Promise<unknown>) => context.ctx!.waitUntil(promise)
    : undefined;
  return new PaymentFlowService(context.env.DB, context.env, waitUntil).query(input.orderNo, userId, input.email);
}

async function internalOnClaimOrderPaid(input: {
  orderNo: string;
  email?: string;
}) {
  const context = getContext<TelefuncContext>();
  if (!context.env?.DB) appError("DATABASE_UNAVAILABLE");
  const userId = context.user?.id ?? null;
  await enforceOrderRequestRateLimit(context.env.DB, {
    action: "CLAIM_PAID",
    userId,
    clientIp: context.clientIp,
  });

  return claimOrderPaid(context.env.DB, input.orderNo, userId, input.email);
}

async function internalOnCancelOrder(input: {
  orderNo: string;
  email?: string;
}) {
  const context = getContext<TelefuncContext>();
  if (!context.env?.DB) appError("DATABASE_UNAVAILABLE");
  const userId = context.user?.id ?? null;
  await enforceOrderRequestRateLimit(context.env.DB, {
    action: "CANCEL_ORDER",
    userId,
    clientIp: context.clientIp,
  });

  return cancelOrderByBuyer(context.env.DB, input.orderNo, userId, input.email);
}

async function internalOnWaitOrderChange(input: {
  orderNo: string;
  email?: string;
  version: string;
}) {
  const context = getContext<TelefuncContext>();
  if (!context.env?.DB) appError("DATABASE_UNAVAILABLE");
  const userId = context.user?.id ?? null;
  // One rate-limit hit per long-poll hang (~7/min per tab at the 9s cap),
  // not per internal DB check; LONG_POLL has its own 30/min allowance.
  await enforceOrderRequestRateLimit(context.env.DB, {
    action: isOrderShortCode(input.orderNo) ? "LONG_POLL_SHORT_CODE" : "LONG_POLL",
    userId,
    clientIp: context.clientIp,
  });
  return waitForOrderChange(context.env.DB, {
    orderNo: input.orderNo,
    userId,
    email: input.email,
    version: typeof input.version === "string" ? input.version.slice(0, 200) : "",
  });
}

export const onWaitOrderChange = telefuncAction(internalOnWaitOrderChange);
export const onListAccountOrders = telefuncAction(internalOnListAccountOrders);
export const onClaimOrderPaid = telefuncAction(internalOnClaimOrderPaid);
export const onCancelOrder = telefuncAction(internalOnCancelOrder);
export const onResumeOrderPayment = telefuncAction(internalOnResumeOrderPayment);
export const onQueryOrder = telefuncAction(internalOnQueryOrder);
