import { and, desc, eq, sql } from "drizzle-orm";
import { createDrizzleDb } from "@/database/drizzle";
import { order } from "@/database/drizzle/schema";
import { orderVersion } from "@/lib/order-progress";
import { isOrderShortCode, normalizeOrderShortCode } from "@/lib/manual-qr";
import { getOrderForQuery, orderAccessCondition } from "@/server/order/service";
import { buyerVisibleOrderCondition } from "@/server/order/retention";

/**
 * One hang stays well inside the Workers/D1 free-tier budget: at most
 * ORDER_LONG_POLL_MAX_CHECKS light queries (1 row, status fields only)
 * plus one full order fetch on exit and one rate-limit write — under the
 * 50-queries-per-invocation D1 free limit. The client re-hangs instantly,
 * so a 9s cap is invisible to buyers.
 */
export const ORDER_LONG_POLL_TIMEOUT_MS = 9_000;
export const ORDER_LONG_POLL_INTERVAL_MS = 200;
/** Before the buyer claims payment nothing can change quickly (merchant
 * confirmation is the next step), so poll the DB at 1s instead of 200ms. */
export const ORDER_LONG_POLL_UNCLAIMED_INTERVAL_MS = 1_000;
export const ORDER_LONG_POLL_MAX_CHECKS = 45;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type OrderSnapshot = {
  status: string;
  paymentStatus: string;
  deliveryStatus: string;
  buyerClaimedPaidAt: Date | null;
  deliveries: string[];
};

function parseDeliverySnapshots(joined: string | null): string[] {
  if (!joined) return [];
  // Snapshots are JSON arrays joined with a unit separator that cannot
  // appear inside JSON.stringify output (control chars are escaped).
  return joined.split("\u001f").flatMap((snapshot) => {
    try {
      const parsed = JSON.parse(snapshot) as unknown;
      return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [snapshot];
    } catch {
      return [snapshot];
    }
  });
}

/**
 * Single lightweight query per check: status fields only, and delivery
 * content is read (in the same statement) only once the order is actually
 * delivered — matching the fingerprint orderVersion() computes client-side.
 */
async function queryOrderSnapshot(
  database: D1Database,
  input: { orderNo: string; userId: string | null; email?: string },
): Promise<OrderSnapshot | null> {
  const db = createDrizzleDb(database);
  const [record] = await db
    .select({
      status: order.status,
      paymentStatus: order.paymentStatus,
      deliveryStatus: order.deliveryStatus,
      buyerClaimedPaidAt: order.buyerClaimedPaidAt,
      deliverySnapshots: sql<string | null>`case when ${order.deliveryStatus} = 'DELIVERED' then (
        select group_concat(contentSnapshot, char(31)) from (
          select contentSnapshot from orderDelivery
          where orderId = ${order.id} and status = 'SUCCESS' and contentSnapshot is not null
          order by id
        )
      ) end`,
    })
    .from(order)
    .where(and(
      isOrderShortCode(input.orderNo)
        ? sql`upper(substr(${order.orderNo}, -6)) = ${normalizeOrderShortCode(input.orderNo)}`
        : and(eq(order.orderNo, input.orderNo), orderAccessCondition(input.userId, input.email)),
      buyerVisibleOrderCondition(),
    ))
    .orderBy(desc(order.createdAt), desc(order.id))
    .limit(1);
  if (!record) return null;
  return {
    status: record.status,
    paymentStatus: record.paymentStatus,
    deliveryStatus: record.deliveryStatus,
    buyerClaimedPaidAt: record.buyerClaimedPaidAt,
    deliveries: parseDeliverySnapshots(record.deliverySnapshots),
  };
}

/**
 * Long-poll one order: hold the request, re-check the DB, and return the
 * moment the buyer-visible state changes. After `timeoutMs` with no change,
 * return `changed: false` and the client immediately re-hangs. Auth is
 * identical to normal order query (guest email match or owning account)
 * on every check. An explicit `intervalMs` overrides both cadences
 * (tests); otherwise claimed/paid orders check every 200ms for a
 * near-instant flip while unclaimed orders check every 1s.
 */
export async function waitForOrderChange(
  database: D1Database,
  input: { orderNo: string; userId: string | null; email?: string; version: string },
  options: { timeoutMs?: number; intervalMs?: number } = {},
) {
  const timeoutMs = options.timeoutMs ?? ORDER_LONG_POLL_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  let checks = 0;
  for (;;) {
    checks += 1;
    const snapshot = await queryOrderSnapshot(database, input);
    if (!snapshot) return { changed: false, order: null, version: input.version };
    const version = orderVersion(snapshot);
    const remaining = deadline - Date.now();
    if (version !== input.version || remaining <= 0 || checks >= ORDER_LONG_POLL_MAX_CHECKS) {
      const fullOrder = await getOrderForQuery(database, input.orderNo, input.userId, input.email);
      if (!fullOrder) return { changed: false, order: null, version: input.version };
      return { changed: version !== input.version, order: fullOrder, version: orderVersion(fullOrder) };
    }
    const awaitingClaim = snapshot.status === "PENDING" && snapshot.paymentStatus === "UNPAID" && !snapshot.buyerClaimedPaidAt;
    const intervalMs = options.intervalMs ?? (awaitingClaim ? ORDER_LONG_POLL_UNCLAIMED_INTERVAL_MS : ORDER_LONG_POLL_INTERVAL_MS);
    await sleep(Math.min(intervalMs, remaining));
  }
}
