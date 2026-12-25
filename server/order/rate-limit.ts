import { appError } from "@/lib/app-error";

export type OrderRequestAction = "QUERY" | "QUERY_SHORT_CODE" | "LONG_POLL_SHORT_CODE" | "LONG_POLL" | "RESUME" | "RECOVERY" | "PREVIEW_DISCOUNT" | "CREATE_PAYMENT" | "CLAIM_PAID" | "CANCEL_ORDER";

const WINDOW_MS = 60_000;
const LIMITS = {
  // QUERY must cover 1s status polling on checkout/payment-result (60/min) plus
  // manual refreshes; full order numbers are 128-bit random so that is safe.
  // QUERY_SHORT_CODE is the 6-character code anyone can type on the lookup
  // page, so it is capped tight (15/min guest) against guessing; a real
  // buyer needs one or two tries. LONG_POLL_SHORT_CODE covers the ~7/min
  // re-hangs of a buyer watching their order found by short code.
  // LONG_POLL counts one hit per ~9s hang (~7/min per waiting tab), so 30/min
  // leaves room for several tabs without letting one IP pin many hangs.
  // RESUME 10/min: buyers legitimately re-open checkout / regenerate the QR
  // a few times (switch device, refresh, claim-then-check); 3/min locked
  // real buyers out. Order access still needs orderNo + email/account.
  GUEST: { QUERY: 180, QUERY_SHORT_CODE: 15, LONG_POLL_SHORT_CODE: 20, LONG_POLL: 30, RESUME: 10, RECOVERY: 3, PREVIEW_DISCOUNT: 20, CREATE_PAYMENT: 10, CLAIM_PAID: 5, CANCEL_ORDER: 5 },
  ACCOUNT: { QUERY: 240, QUERY_SHORT_CODE: 30, LONG_POLL_SHORT_CODE: 20, LONG_POLL: 30, RESUME: 10, RECOVERY: 3, PREVIEW_DISCOUNT: 60, CREATE_PAYMENT: 30, CLAIM_PAID: 20, CANCEL_ORDER: 20 },
} as const;

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

export function orderRequestLimit(action: OrderRequestAction, authenticated: boolean) {
  return LIMITS[authenticated ? "ACCOUNT" : "GUEST"][action];
}

/**
 * Extra IP-dimension cap applied on top of the account cap, so rotating
 * accounts from one address cannot multiply the allowance. Deliberately
 * looser than either single-identity limit (shared NAT / several tabs).
 */
export function orderRequestIpLimit(action: OrderRequestAction) {
  return Math.max(LIMITS.ACCOUNT[action], LIMITS.GUEST[action]) * 2;
}

export function orderRequestIdentity(userId: string | null, clientIp: string | null | undefined) {
  if (userId) return `user:${userId}`;
  const normalizedIp = clientIp?.trim();
  return normalizedIp ? `ip:${normalizedIp}` : "ip:unknown";
}

export async function hashOrderRequestKey(action: OrderRequestAction, identity: string) {
  const payload = new TextEncoder().encode(`order-request:${action}:${identity}`);
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", payload)));
}

async function consumeRateLimit(database: D1Database, action: OrderRequestAction, identity: string, limit: number, now: number) {
  const keyHash = await hashOrderRequestKey(action, identity);
  const result = await database.prepare(`
    INSERT INTO orderRequestRateLimit (keyHash, requestCount, expiresAt, createdAt, updatedAt)
    VALUES (?, 1, ?, ?, ?)
    ON CONFLICT(keyHash) DO UPDATE SET
      requestCount = CASE
        WHEN orderRequestRateLimit.expiresAt <= excluded.updatedAt THEN 1
        ELSE orderRequestRateLimit.requestCount + 1
      END,
      expiresAt = CASE
        WHEN orderRequestRateLimit.expiresAt <= excluded.updatedAt THEN excluded.expiresAt
        ELSE orderRequestRateLimit.expiresAt
      END,
      updatedAt = excluded.updatedAt
    RETURNING requestCount
  `).bind(keyHash, now + WINDOW_MS, now, now).first<{ requestCount: number }>();

  if (!result || result.requestCount > limit) appError(action === "RECOVERY" ? "OTP_RATE_LIMITED" : "ORDER_QUERY_RATE_LIMITED");
}

export async function enforceOrderRequestRateLimit(
  database: D1Database,
  input: {
    action: OrderRequestAction;
    userId: string | null;
    clientIp?: string | null;
    now?: Date;
  },
) {
  const now = input.now?.getTime() ?? Date.now();
  const identity = orderRequestIdentity(input.userId, input.clientIp);
  await consumeRateLimit(database, input.action, identity, orderRequestLimit(input.action, Boolean(input.userId)), now);
  // Account requests also count against their IP (looser cap above) so a
  // single address cannot fan out across many accounts.
  const normalizedIp = input.clientIp?.trim();
  if (input.userId && normalizedIp) {
    await consumeRateLimit(database, input.action, `ip:${normalizedIp}`, orderRequestIpLimit(input.action), now);
  }
}
