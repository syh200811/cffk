import { orderVersion, shouldPollOrder, type OrderProgressInput } from "./order-progress";

export type LongPollResult<T> = { changed: boolean; order: T | null; version: string };

/** Server holds a poll for ~25s; give the round trip a little headroom. */
export const ORDER_LONG_POLL_REQUEST_TIMEOUT_MS = 35_000;
/** Consecutive failures before the page is told the connection looks lost. */
export const ORDER_LONG_POLL_FAILURE_THRESHOLD = 3;

/**
 * Client long-poll loop: hang one request, apply the result the instant it
 * returns, immediately re-hang. Errors back off (0.5s → 5s). `stop()` ends
 * the loop; callers stop on hide/unmount and restart on visible.
 *
 * A single request is abandoned after `timeoutMs` (the AbortSignal is passed
 * to `wait` for transports that support it; telefunc fetches ignore it, so
 * the abandoned request just finishes server-side and its result is dropped).
 * A `null` order from the server counts as a failure and is retried with
 * backoff instead of silently stopping the loop. After
 * `failureThreshold` consecutive failures `onConnectionLost` fires once;
 * the next success fires `onRecovered`.
 */
export function startOrderLongPoll<T extends OrderProgressInput>(options: {
  getOrder: () => T | null;
  wait: (version: string, signal: AbortSignal) => Promise<LongPollResult<T>>;
  onOrder: (order: T) => void;
  onConnectionLost?: () => void;
  onRecovered?: () => void;
  timeoutMs?: number;
  failureThreshold?: number;
}) {
  const timeoutMs = options.timeoutMs ?? ORDER_LONG_POLL_REQUEST_TIMEOUT_MS;
  const failureThreshold = options.failureThreshold ?? ORDER_LONG_POLL_FAILURE_THRESHOLD;
  let stopped = false;
  let backoffMs = 500;
  let consecutiveFailures = 0;
  let connectionLost = false;

  function noteSuccess() {
    consecutiveFailures = 0;
    backoffMs = 500;
    if (connectionLost) {
      connectionLost = false;
      options.onRecovered?.();
    }
  }

  async function noteFailure() {
    consecutiveFailures += 1;
    if (!connectionLost && consecutiveFailures >= failureThreshold) {
      connectionLost = true;
      options.onConnectionLost?.();
    }
    await new Promise((resolve) => setTimeout(resolve, backoffMs));
    backoffMs = Math.min(backoffMs * 2, 5000);
  }

  void (async () => {
    while (!stopped) {
      const current = options.getOrder();
      if (!shouldPollOrder(current)) return;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          options.wait(orderVersion(current as T), controller.signal),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error("order long poll timed out"));
            }, timeoutMs);
          }),
        ]);
        if (stopped) return;
        if (!result.order) {
          // Server could not see the order (deleted / auth mismatch). Do not
          // silently stop: retry like a failure so the page can surface the
          // connection-lost hint instead of freezing on a stale status.
          await noteFailure();
          continue;
        }
        noteSuccess();
        options.onOrder(result.order);
      } catch {
        if (stopped) return;
        await noteFailure();
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  })();
  return () => { stopped = true; };
}
