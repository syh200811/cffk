/**
 * Better Auth rate-limit storage backed by the existing
 * orderRequestRateLimit table (fixed-window counters keyed by hash), so
 * sign-in/sign-up limits survive across Worker isolates instead of living
 * in per-isolate memory. No new table or migration needed: `consume` is a
 * single atomic upsert, and keys (which embed the client IP) are hashed
 * before storage, matching the order rate limiter.
 */
export function createBetterAuthRateLimitStorage(
  database: D1Database,
  now: () => number = () => Date.now(),
) {
  async function keyHash(key: string) {
    const payload = new TextEncoder().encode(`better-auth-rate-limit:${key}`);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", payload));
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  return {
    async get(key: string) {
      const row = await database
        .prepare("SELECT requestCount, expiresAt, updatedAt FROM orderRequestRateLimit WHERE keyHash = ?")
        .bind(await keyHash(key))
        .first<{ requestCount: number; expiresAt: number; updatedAt: number }>();
      if (!row || row.expiresAt <= now()) return null;
      return { key, count: row.requestCount, lastRequest: row.updatedAt };
    },
    async set(key: string, value: { count: number; lastRequest: number }) {
      // Legacy fallback path only (Better Auth uses consume when present);
      // the window length is unknown here, so keep the row for a minute.
      const expiresAt = value.lastRequest + 60_000;
      await database.prepare(`
        INSERT INTO orderRequestRateLimit (keyHash, requestCount, expiresAt, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(keyHash) DO UPDATE SET
          requestCount = excluded.requestCount,
          expiresAt = excluded.expiresAt,
          updatedAt = excluded.updatedAt
      `).bind(await keyHash(key), value.count, expiresAt, value.lastRequest, value.lastRequest).run();
    },
    async consume(key: string, rule: { window: number; max: number }) {
      const currentTime = now();
      const windowMs = rule.window * 1000;
      const row = await database.prepare(`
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
        RETURNING requestCount, expiresAt
      `).bind(await keyHash(key), currentTime + windowMs, currentTime, currentTime)
        .first<{ requestCount: number; expiresAt: number }>();
      if (!row) return { allowed: false, retryAfter: rule.window };
      if (row.requestCount <= rule.max) return { allowed: true, retryAfter: null };
      return {
        allowed: false,
        retryAfter: Math.max(1, Math.ceil((row.expiresAt - currentTime) / 1000)),
      };
    },
  };
}
