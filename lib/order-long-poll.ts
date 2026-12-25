import { orderVersion, shouldPollOrder, type OrderProgressInput } from "./order-progress";

export type LongPollResult<T> = { changed: boolean; order: T | null; version: string };

/**
 * Client long-poll loop: hang one request, apply the result the instant it
 * returns, immediately re-hang. Errors back off (0.5s → 5s). `stop()` ends
 * the loop; callers stop on hide/unmount and restart on visible.
 */
export function startOrderLongPoll<T extends OrderProgressInput>(options: {
  getOrder: () => T | null;
  wait: (version: string) => Promise<LongPollResult<T>>;
  onOrder: (order: T) => void;
}) {
  let stopped = false;
  let backoffMs = 500;
  void (async () => {
    while (!stopped) {
      const current = options.getOrder();
      if (!shouldPollOrder(current)) return;
      try {
        const result = await options.wait(orderVersion(current as T));
        backoffMs = 500;
        if (stopped) return;
        if (result.order) options.onOrder(result.order);
        if (!result.order) return;
      } catch {
        if (stopped) return;
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        backoffMs = Math.min(backoffMs * 2, 5000);
      }
    }
  })();
  return () => { stopped = true; };
}
