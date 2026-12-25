// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { afterEach, describe, expect, test } from "bun:test";
import { placeholderSignUpAllowed, usernamePlaceholderEmail } from "../../lib/username-account.ts";
import { discountAllowsProduct } from "../../server/discount/service.ts";
import { processOrderEvents } from "../../server/email/order-events.ts";
import { builtInEmailTemplate, getEmailTemplateDefinition } from "../../server/email/template-definitions.ts";
import { claimOrderPaid, createOrder, getOrderForQuery } from "../../server/order/service.ts";
import { parseProviderConfig } from "../../server/payment/registry.ts";
import { pushScenes } from "../../server/push/types.ts";
import { pruneExpiredRateLimits } from "../../server/scheduled.ts";
import { captureRejectionCode } from "../helpers/assertions.ts";
import { seedProduct, seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";

const databases: Array<ReturnType<typeof createTestDatabase>> = [];
afterEach(() => {
  while (databases.length) databases.pop()!.close();
});

function freshDb() {
  const ctx = createTestDatabase();
  databases.push(ctx);
  seedSiteSettings(ctx.sqlite, { siteName: "小窝", currency: "CNY", exchangeRate: 1 });
  return ctx;
}

function seedManualProduct(ctx: ReturnType<typeof createTestDatabase>) {
  return seedProduct(ctx.sqlite, {
    slug: "manual-item",
    sku: { deliveryType: "MANUAL", fixedDeliveryContent: null, physicalStock: null, price: 100, minBuy: 1, maxBuy: 1 },
  });
}

function orderInput(productId: number, skuId: number, extra: Record<string, unknown> = {}) {
  return {
    productId,
    productSkuId: skuId,
    quantity: 1,
    paymentProvider: "MANUAL_QR" as const,
    contactType: "EMAIL" as const,
    contactValue: "buyer@example.com",
    ...extra,
  };
}

describe("placeholder email anti-squatting", () => {
  test("placeholder sign-up requires the matching valid username", () => {
    // Legitimate username registration.
    expect(placeholderSignUpAllowed(usernamePlaceholderEmail("zhangyu01"), "zhangyu01")).toBe(true);
    expect(placeholderSignUpAllowed("ZhangYu01@account.local", "zhangyu01")).toBe(true);
    // Squatting attempts: no username, different username, invalid username.
    expect(placeholderSignUpAllowed("victim@account.local", undefined)).toBe(false);
    expect(placeholderSignUpAllowed("victim@account.local", "")).toBe(false);
    expect(placeholderSignUpAllowed("victim@account.local", "attacker1")).toBe(false);
    expect(placeholderSignUpAllowed("ab@account.local", "ab")).toBe(false);
    expect(placeholderSignUpAllowed("1abc@account.local", "1abc")).toBe(false);
    // Real emails are unaffected.
    expect(placeholderSignUpAllowed("buyer@example.com", undefined)).toBe(true);
    expect(placeholderSignUpAllowed("buyer@example.com", "zhangyu01")).toBe(true);
  });
});

describe("claimOrderPaid", () => {
  test("claim on a closed order does not fake success", async () => {
    const ctx = freshDb();
    const { productId, skuId } = seedManualProduct(ctx);
    const created = await createOrder(ctx.database, orderInput(productId, skuId), null);
    const claimed = await claimOrderPaid(ctx.database, created.orderNo, null, "buyer@example.com");
    expect(claimed.buyerClaimedPaidAt).toBeInstanceOf(Date);

    // Merchant/timeout closes it; a repeat claim must now fail instead of
    // returning the old claim time as if it just succeeded.
    ctx.sqlite.query("UPDATE `order` SET status = 'CLOSED' WHERE orderNo = ?").run(created.orderNo);
    expect(await captureRejectionCode(() =>
      claimOrderPaid(ctx.database, created.orderNo, null, "buyer@example.com"),
    )).toBe("ORDER_NOT_PAYABLE");

    // A never-claimed closed order fails too, and writes no claim/log/event.
    const second = await createOrder(ctx.database, orderInput(productId, skuId), null);
    ctx.sqlite.query("UPDATE `order` SET status = 'CLOSED' WHERE orderNo = ?").run(second.orderNo);
    expect(await captureRejectionCode(() =>
      claimOrderPaid(ctx.database, second.orderNo, null, "buyer@example.com"),
    )).toBe("ORDER_NOT_PAYABLE");
    const row = ctx.sqlite.query("SELECT buyerClaimedPaidAt FROM `order` WHERE orderNo = ?").get(second.orderNo) as { buyerClaimedPaidAt: number | null };
    expect(row.buyerClaimedPaidAt).toBeNull();
    const events = ctx.sqlite.query("SELECT count(*) AS c FROM orderEvent WHERE orderId = ?").get(second.id) as { c: number };
    expect(events.c).toBe(0);
  });

  test("successful claim enqueues one CLAIMED merchant event; no channel configured is not an error", async () => {
    const ctx = freshDb();
    const { productId, skuId } = seedManualProduct(ctx);
    const created = await createOrder(ctx.database, orderInput(productId, skuId, { buyerNote: "付了麻烦确认" }), null);

    await claimOrderPaid(ctx.database, created.orderNo, null, "buyer@example.com");
    // Idempotent repeat must not enqueue a second event.
    await claimOrderPaid(ctx.database, created.orderNo, null, "buyer@example.com");

    const events = ctx.sqlite.query("SELECT scene, status FROM orderEvent WHERE orderId = ?").all(created.id) as Array<{ scene: string; status: string }>;
    expect(events).toEqual([{ scene: "CLAIMED", status: "PENDING" }]);

    // Scene + template exist, with a built-in template for unseeded stores.
    expect(pushScenes).toContain("CLAIMED");
    expect(getEmailTemplateDefinition("CLAIMED").title).toContain("已付款");
    expect(builtInEmailTemplate("CLAIMED")?.subject).toContain("{{shortCode}}");

    // No push channel / admin recipient configured: dispatch is SKIPPED
    // and the event still completes instead of retrying forever.
    const result = await processOrderEvents(ctx.database, {});
    expect(result).toEqual({ attempted: 1, processed: 1, failed: 0 });
    const after = ctx.sqlite.query("SELECT status FROM orderEvent WHERE orderId = ?").get(created.id) as { status: string };
    expect(after.status).toBe("PROCESSED");
  });

  test("order query echoes contact, buyer note and created time", async () => {
    const ctx = freshDb();
    const { productId, skuId } = seedManualProduct(ctx);
    const created = await createOrder(ctx.database, orderInput(productId, skuId, { buyerNote: "备注内容" }), null);
    const queried = await getOrderForQuery(ctx.database, created.orderNo, null, "buyer@example.com");
    expect(queried?.contactType).toBe("EMAIL");
    expect(queried?.contactValue).toBe("buyer@example.com");
    expect(queried?.buyerNote).toBe("备注内容");
    expect(queried?.createdAt).toBeInstanceOf(Date);
  });
});

describe("pending-order caps stack account and IP", () => {
  test("account order is rejected when its IP already holds 5 guest pending orders", async () => {
    const ctx = freshDb();
    const now = Date.now();
    ctx.sqlite.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES ('buyer-1', 'Buyer', 'b1@example.com', 1, 0, ?, ?)").run(now, now);
    const { productId, skuId } = seedManualProduct(ctx);
    for (let i = 0; i < 5; i++) {
      await createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.9" }), null);
    }
    // The account itself has zero pending orders; the IP dimension blocks it.
    expect(await captureRejectionCode(() =>
      createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.9" }), "buyer-1"),
    )).toBe("ORDER_TOO_MANY_PENDING");
    const otherIp = await createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.10" }), "buyer-1");
    expect(otherIp.orderNo).toBeTruthy();
  });
});

describe("discount product scope fails closed", () => {
  test("malformed productIds never widen the coupon", () => {
    expect(discountAllowsProduct(null, 1)).toBe(true);
    expect(discountAllowsProduct("", 1)).toBe(true);
    expect(discountAllowsProduct("1,2", 2)).toBe(true);
    expect(discountAllowsProduct("1,2", 3)).toBe(false);
    expect(discountAllowsProduct("abc", 1)).toBe(false);
    expect(discountAllowsProduct("1,abc", 1)).toBe(false);
    expect(discountAllowsProduct("1,,2", 1)).toBe(false);
    expect(discountAllowsProduct("0", 1)).toBe(false);
    expect(discountAllowsProduct("-1", 1)).toBe(false);
    expect(discountAllowsProduct("1.5", 1)).toBe(false);
    expect(discountAllowsProduct("1a", 1)).toBe(false);
  });
});

describe("MANUAL_QR config parsing", () => {
  const config = {
    schemaVersion: 1,
    channels: ["alipay"],
    alipayQrImage: "https://cdn.example.com/alipay-qr.png",
    wxpayQrImage: "",
    notice: "",
    returnUrl: "/payment-result",
  };

  test("a stored notifyUrl is ignored instead of invalidating the provider", () => {
    const parsed = parseProviderConfig("MANUAL_QR", JSON.stringify({ ...config, notifyUrl: "https://shop.example.com/api/payments/manual/notify" }));
    expect(parsed.schemaVersion).toBe(1);
    // Even a malformed notifyUrl value is ignored.
    expect(parseProviderConfig("MANUAL_QR", JSON.stringify({ ...config, notifyUrl: 12345 })).schemaVersion).toBe(1);
  });

  test("other unknown keys still fail validation", () => {
    expect(() => parseProviderConfig("MANUAL_QR", JSON.stringify({ ...config, bogusKey: true }))).toThrow("PAYMENT_CONFIG_INVALID");
  });
});

describe("rate-limit pruning", () => {
  test("expired rows are deleted in batches, live rows kept", async () => {
    const ctx = freshDb();
    const now = Date.now();
    const insert = ctx.sqlite.query("INSERT INTO orderRequestRateLimit (keyHash, requestCount, expiresAt, createdAt, updatedAt) VALUES (?, 1, ?, ?, ?)");
    for (let i = 0; i < 3; i++) insert.run(`expired-${i}`, now - 1000, now - 2000, now - 2000);
    insert.run("live-1", now + 60_000, now, now);
    const deleted = await pruneExpiredRateLimits(ctx.database, new Date(now));
    expect(deleted).toBe(3);
    const rows = ctx.sqlite.query("SELECT keyHash FROM orderRequestRateLimit").all() as Array<{ keyHash: string }>;
    expect(rows).toEqual([{ keyHash: "live-1" }]);
  });
});
