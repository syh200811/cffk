import { and, eq, gte, isNotNull, or, sql } from "drizzle-orm";
import { createDrizzleDb } from "@/database/drizzle";
import { card, order, productV2 } from "@/database/drizzle/schema";
import { getSiteSettings } from "@/server/site/public-settings";
import { formatCnyMinor } from "@/lib/money";
import { buildDashboardOrderTrend, dashboardTodayStart, dashboardTrendStart, type DashboardOrderTrendPoint } from "@/lib/dashboard-trend";

export type DashboardData = {
  metrics: {
    totalOrders: number;
    paidOrders: number;
    paidAmount: string;
    activeProducts: number;
    availableCards: number;
    todayPaidAmount: string;
    pendingConfirmOrders: number;
    pendingDeliveryOrders: number;
  };
  orderTrend: DashboardOrderTrendPoint[];
};

/** Today's paid amount (formatted), shared by the dashboard badge refresh. */
export async function getTodayPaidAmount(database: D1Database): Promise<string> {
  const db = createDrizzleDb(database);
  const settings = await getSiteSettings(database);
  const todayStart = dashboardTodayStart(new Date(), settings.timezone);
  const [today] = await db.select({
    todayPaidAmount: sql<number>`sum(case when ${order.paymentStatus} = 'PAID' then ${order.baseAmount} else 0 end)`,
  }).from(order).where(gte(order.paidAt, todayStart));
  return formatCnyMinor(today?.todayPaidAmount ?? 0);
}

export async function getDashboardData(database: D1Database): Promise<DashboardData> {
  const db = createDrizzleDb(database);
  const settings = await getSiteSettings(database);
  const now = new Date();
  const trendStart = dashboardTrendStart(now, settings.timezone);
  const todayStart = dashboardTodayStart(now, settings.timezone);

  const [orders, products, cards, trendOrders, today, pending, pendingDelivery] = await Promise.all([
    db.select({
      totalOrders: sql<number>`count(*)`,
      paidOrders: sql<number>`sum(case when ${order.paymentStatus} = 'PAID' then 1 else 0 end)`,
      paidAmount: sql<number>`sum(case when ${order.paymentStatus} = 'PAID' then ${order.baseAmount} else 0 end)`,
    }).from(order),
    db.select({ activeProducts: sql<number>`count(*)` }).from(productV2).where(eq(productV2.status, "ACTIVE")),
    db.select({ count: sql<number>`count(*)` }).from(card).where(eq(card.status, "UNUSED")),
    db
      .select({
        createdAt: order.createdAt,
        paymentStatus: order.paymentStatus,
      })
      .from(order)
      .where(gte(order.createdAt, trendStart)),
    db.select({
      todayPaidAmount: sql<number>`sum(case when ${order.paymentStatus} = 'PAID' then ${order.baseAmount} else 0 end)`,
    }).from(order).where(gte(order.paidAt, todayStart)),
    db.select({ count: sql<number>`count(*)` }).from(order).where(and(
      eq(order.paymentProvider, "MANUAL_QR"),
      eq(order.status, "PENDING"),
      eq(order.paymentStatus, "UNPAID"),
      isNotNull(order.buyerClaimedPaidAt),
    )),
    db.select({ count: sql<number>`count(*)` }).from(order).where(and(
      eq(order.paymentStatus, "PAID"),
      or(eq(order.deliveryStatus, "NOT_DELIVERED"), eq(order.deliveryStatus, "FAILED")),
    )),
  ]);

  return {
    metrics: {
      totalOrders: orders[0]?.totalOrders ?? 0,
      paidOrders: orders[0]?.paidOrders ?? 0,
      paidAmount: formatCnyMinor(orders[0]?.paidAmount ?? 0),
      activeProducts: products[0]?.activeProducts ?? 0,
      availableCards: cards[0]?.count ?? 0,
      todayPaidAmount: formatCnyMinor(today[0]?.todayPaidAmount ?? 0),
      pendingConfirmOrders: pending[0]?.count ?? 0,
      pendingDeliveryOrders: pendingDelivery[0]?.count ?? 0,
    },
    orderTrend: buildDashboardOrderTrend(trendOrders, settings.timezone, now),
  };
}
