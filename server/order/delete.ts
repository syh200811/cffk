const DELETE_ORDER_BATCH_SIZE = 90;

function sqlPlaceholders(count: number) {
  return Array.from({ length: count }, () => "?").join(", ");
}

/**
 * Permanently deletes closed, unpaid orders. `orderDelivery` has no cascade
 * action, so children are removed in the same transaction. Both statements
 * repeat the status predicate so a race with a late payment can never delete a
 * paid order or its delivery records.
 */
export async function deleteClosedOrders(database: D1Database, orderIds: number[]) {
  let deleted = 0;
  for (let offset = 0; offset < orderIds.length; offset += DELETE_ORDER_BATCH_SIZE) {
    const chunk = orderIds.slice(offset, offset + DELETE_ORDER_BATCH_SIZE);
    const list = sqlPlaceholders(chunk.length);
    const results = await database.batch([
      database.prepare(`DELETE FROM orderDelivery WHERE orderId IN (SELECT id FROM \`order\` WHERE id IN (${list}) AND status = 'CLOSED' AND paymentStatus <> 'PAID')`).bind(...chunk),
      database.prepare(`DELETE FROM \`order\` WHERE id IN (${list}) AND status = 'CLOSED' AND paymentStatus <> 'PAID' RETURNING id`).bind(...chunk),
    ]);
    deleted += results[1]?.results.length ?? 0;
  }
  return deleted;
}

export const ORDER_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const ORDER_RETENTION_MAX_BATCHES = 20;

// Child tables that hold per-order rows. `card` is only unlinked (a sold
// card must stay sold), everything else is deleted with the order so no
// orphan rows or delivery contents survive the retention cutoff.
const ORDER_CHILD_TABLES = [
  "supplierOrder",
  "orderDelivery",
  "paymentAttempt",
  "automaticDeliveryJob",
  "orderEvent",
  "paymentLog",
] as const;

/**
 * Retention cleanup chosen by the merchant: orders older than 30 days are
 * permanently deleted whatever their status (paid and delivered included),
 * together with their child rows, in one batch transaction per chunk.
 * This is a separate rule from deleteClosedOrders above, whose
 * closed-and-unpaid predicate guards manual deletion and stays untouched.
 * Every statement re-selects the same oldest chunk by the createdAt cutoff,
 * so orders inside the retention window can never be touched.
 */
export async function pruneExpiredOrders(database: D1Database, now = new Date()) {
  const cutoffMs = now.getTime() - ORDER_RETENTION_MS;
  const oldestChunk = `(SELECT id FROM \`order\` WHERE createdAt < ? ORDER BY createdAt, id LIMIT ?)`;
  let deleted = 0;
  for (let batch = 0; batch < ORDER_RETENTION_MAX_BATCHES; batch += 1) {
    const statements = [
      database.prepare(`UPDATE card SET orderId = NULL WHERE orderId IN ${oldestChunk}`).bind(cutoffMs, DELETE_ORDER_BATCH_SIZE),
      database.prepare(`DELETE FROM pushRetry WHERE pushLogId IN (SELECT id FROM pushLog WHERE orderId IN ${oldestChunk})`).bind(cutoffMs, DELETE_ORDER_BATCH_SIZE),
      database.prepare(`DELETE FROM pushLog WHERE orderId IN ${oldestChunk}`).bind(cutoffMs, DELETE_ORDER_BATCH_SIZE),
      ...ORDER_CHILD_TABLES.map((table) =>
        database.prepare(`DELETE FROM ${table} WHERE orderId IN ${oldestChunk}`).bind(cutoffMs, DELETE_ORDER_BATCH_SIZE),
      ),
      database.prepare(`DELETE FROM \`order\` WHERE id IN ${oldestChunk} RETURNING id`).bind(cutoffMs, DELETE_ORDER_BATCH_SIZE),
    ];
    const results = await database.batch(statements);
    const removed = results[results.length - 1]?.results.length ?? 0;
    deleted += removed;
    if (removed < DELETE_ORDER_BATCH_SIZE) break;
  }
  return deleted;
}
