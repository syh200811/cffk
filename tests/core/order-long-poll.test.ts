// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { afterEach, describe, expect, test } from "bun:test";

import { orderVersion } from "../../lib/order-progress.ts";
import { waitForOrderChange } from "../../server/order/long-poll.ts";
import { getOrderForQuery } from "../../server/order/service.ts";
import { seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";

const databases: Array<ReturnType<typeof createTestDatabase>> = [];
afterEach(() => { while (databases.length) databases.pop()!.close(); });

function seedOrder(ctx: ReturnType<typeof createTestDatabase>) {
  seedSiteSettings(ctx.sqlite, { siteName: "小窝", currency: "CNY", exchangeRate: 1 });
  const now = Date.now();
  ctx.sqlite.query(
    `INSERT INTO "order" (orderNo, status, paymentStatus, deliveryStatus, contactType, contactValue, contactEmailNormalized,
      productNameSnapshot, unitPrice, quantity, amount, deliveryTypeSnapshot, currency, baseAmount, exchangeRate, paymentProvider, createdAt, updatedAt)
     VALUES ('ORDlongpoll1', 'PENDING', 'UNPAID', 'NOT_DELIVERED', 'EMAIL', 'buyer@example.com', 'buyer@example.com',
      '转卖商品', 2500, 1, 2500, 'MANUAL', 'CNY', 2500, 1, 'MANUAL_QR', ?, ?)`,
  ).run(now, now);
}

describe("订单长轮询", () => {
  test("状态一变立刻返回（感知延迟<0.3秒量级）", async () => {
    const ctx = createTestDatabase(); databases.push(ctx); seedOrder(ctx);
    const before = await getOrderForQuery(ctx.database, "ORDlongpoll1", null, "buyer@example.com");
    const version = orderVersion(before!);
    const started = Date.now();
    const waiting = waitForOrderChange(ctx.database,
      { orderNo: "ORDlongpoll1", userId: null, email: "buyer@example.com", version },
      { timeoutMs: 5000, intervalMs: 50 });
    setTimeout(() => {
      ctx.sqlite.query(`UPDATE "order" SET paymentStatus = 'PAID', status = 'PAID' WHERE orderNo = 'ORDlongpoll1'`).run();
    }, 120);
    const result = await waiting;
    const elapsed = Date.now() - started;
    expect(result.changed).toBe(true);
    expect(result.order?.paymentStatus).toBe("PAID");
    expect(elapsed).toBeLessThan(1000);
  });

  test("无变化到超时优雅返回 changed=false", async () => {
    const ctx = createTestDatabase(); databases.push(ctx); seedOrder(ctx);
    const before = await getOrderForQuery(ctx.database, "ORDlongpoll1", null, "buyer@example.com");
    const started = Date.now();
    const result = await waitForOrderChange(ctx.database,
      { orderNo: "ORDlongpoll1", userId: null, email: "buyer@example.com", version: orderVersion(before!) },
      { timeoutMs: 300, intervalMs: 50 });
    expect(result.changed).toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(300);
  });

  test("邮箱不对查不到，不绕过鉴权", async () => {
    const ctx = createTestDatabase(); databases.push(ctx); seedOrder(ctx);
    const result = await waitForOrderChange(ctx.database,
      { orderNo: "ORDlongpoll1", userId: null, email: "wrong@example.com", version: "x" },
      { timeoutMs: 300, intervalMs: 50 });
    expect(result.order).toBeNull();
  });
});
