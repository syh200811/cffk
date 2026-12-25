import { orderVersion } from "@/lib/order-progress";
import { getOrderForQuery } from "@/server/order/service";

export const ORDER_LONG_POLL_TIMEOUT_MS = 25_000;
export const ORDER_LONG_POLL_INTERVAL_MS = 200;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Long-poll one order: hold the request, re-check the DB every 200ms, and
 * return the moment the buyer-visible state changes (perceived delay <0.3s).
 * After `timeoutMs` with no change, return `changed: false` and the client
 * immediately re-hangs. Auth is identical to normal order query
 * (guest email match or owning account) on every check.
 */
export async function waitForOrderChange(
  database: D1Database,
  input: { orderNo: string; userId: string | null; email?: string; version: string },
  options: { timeoutMs?: number; intervalMs?: number } = {},
) {
  const timeoutMs = options.timeoutMs ?? ORDER_LONG_POLL_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? ORDER_LONG_POLL_INTERVAL_MS;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const order = await getOrderForQuery(database, input.orderNo, input.userId, input.email);
    if (!order) return { changed: false, order: null, version: input.version };
    const version = orderVersion(order);
    if (version !== input.version) return { changed: true, order, version };
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { changed: false, order, version };
    await sleep(Math.min(intervalMs, remaining));
  }
}
