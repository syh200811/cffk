// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { afterEach, describe, expect, test } from "bun:test";
import { provideTelefuncContext } from "telefunc";

import { createBetterAuthRateLimitStorage } from "../../server/auth/rate-limit-storage.ts";
import { getPublicProductDetail, invalidatePublicCatalogCache } from "../../server/catalog/public.ts";
import { onGetEmailProviders } from "../../server/email/admin.telefunc.ts";
import { captureRequest } from "../../server/error-handling.ts";
import { onGetAdminOrders } from "../../server/order/admin.telefunc.ts";
import {
  ORDER_LONG_POLL_INTERVAL_MS,
  ORDER_LONG_POLL_MAX_CHECKS,
  ORDER_LONG_POLL_TIMEOUT_MS,
  ORDER_LONG_POLL_UNCLAIMED_INTERVAL_MS,
  waitForOrderChange,
} from "../../server/order/long-poll.ts";
import { enforceOrderRequestRateLimit, orderRequestIpLimit, orderRequestLimit } from "../../server/order/rate-limit.ts";
import {
  cancelOrderByBuyer,
  claimOrderPaid,
  closeExpiredPendingOrders,
  confirmOrderPayment,
  createOrder,
  getOrderForQuery,
} from "../../server/order/service.ts";
import { orderVersion } from "../../lib/order-progress.ts";
import { dispatchPush } from "../../server/push/service.ts";
import { invalidateSiteSettings } from "../../server/site/public-settings.ts";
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
  invalidateSiteSettings(ctx.database);
  invalidatePublicCatalogCache();
  return ctx;
}

function seedCardProduct(ctx: ReturnType<typeof createTestDatabase>, cards: string[], slug = "card-item") {
  const { productId, skuId } = seedProduct(ctx.sqlite, {
    slug,
    sku: { deliveryType: "CARD_AUTO", fixedDeliveryContent: null, price: 100, minBuy: 1, maxBuy: 10 },
  });
  const now = Date.now();
  for (const content of cards) {
    ctx.sqlite
      .query("INSERT INTO card (productId, productSkuId, content, status, createdAt, updatedAt) VALUES (?, ?, ?, 'UNUSED', ?, ?)")
      .run(productId, skuId, content, now, now);
  }
  return { productId, skuId };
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

function cardRows(ctx: ReturnType<typeof createTestDatabase>) {
  return ctx.sqlite.query("SELECT content, status, orderId FROM card ORDER BY id").all() as Array<{
    content: string;
    status: string;
    orderId: number | null;
  }>;
}

describe("CARD_AUTO 预留", () => {
  test("并发抢最后一张只成一单，卡预留给胜者", async () => {
    const ctx = freshDb();
    const { productId, skuId } = seedCardProduct(ctx, ["ONLY-CARD"]);
    const results = await Promise.allSettled([
      createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.1" }), null),
      createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.2" }), null),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toContain("PRODUCT_STOCK_NOT_ENOUGH");
    const cards = cardRows(ctx);
    expect(cards).toHaveLength(1);
    expect(cards[0]?.status).toBe("RESERVED");
    expect(cards[0]?.orderId).toBe((fulfilled[0] as PromiseFulfilledResult<{ id: number }>).value.id);
    const orderCount = ctx.sqlite.query("SELECT count(*) AS c FROM `order`").get() as { c: number };
    expect(orderCount.c).toBe(1);
  });

  test("待付款占用库存：预留后第二单买不到，取消后释放可再买", async () => {
    const ctx = freshDb();
    const { productId, skuId } = seedCardProduct(ctx, ["CARD-1"]);
    const first = await createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.1" }), null);
    expect(cardRows(ctx)[0]?.status).toBe("RESERVED");
    expect(await captureRejectionCode(() =>
      createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.2" }), null),
    )).toBe("PRODUCT_STOCK_NOT_ENOUGH");

    await cancelOrderByBuyer(ctx.database, first.orderNo, null, "buyer@example.com");
    expect(cardRows(ctx)[0]).toEqual({ content: "CARD-1", status: "UNUSED", orderId: null });

    const second = await createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.2" }), null);
    expect(cardRows(ctx)[0]?.orderId).toBe(second.id);
  });

  test("超时关单释放预留卡", async () => {
    const ctx = freshDb();
    const { productId, skuId } = seedCardProduct(ctx, ["CARD-1"]);
    await createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.1" }), null);
    expect(cardRows(ctx)[0]?.status).toBe("RESERVED");
    const result = await closeExpiredPendingOrders(ctx.database, new Date(Date.now() + 60_000));
    expect(result.closed).toBe(1);
    expect(cardRows(ctx)[0]).toEqual({ content: "CARD-1", status: "UNUSED", orderId: null });
  });

  test("预留后确认到账，分配到预留的那张卡", async () => {
    const ctx = freshDb();
    const { productId, skuId } = seedCardProduct(ctx, ["CARD-A", "CARD-B"]);
    const created = await createOrder(ctx.database, orderInput(productId, skuId, { quantity: 2, clientIp: "203.0.113.1" }), null);
    expect(cardRows(ctx).map((c) => c.status)).toEqual(["RESERVED", "RESERVED"]);
    const outcome = await confirmOrderPayment(ctx.database, created.id);
    expect(outcome.outcome).toBe("CONFIRMED");
    expect(cardRows(ctx).map((c) => c.status)).toEqual(["SOLD", "SOLD"]);
    const queried = await getOrderForQuery(ctx.database, created.orderNo, null, "buyer@example.com");
    expect(queried?.deliveries).toEqual(["CARD-A", "CARD-B"]);
  });
});

describe("占库存防护（待付款上限）", () => {
  function seedManualProduct(ctx: ReturnType<typeof createTestDatabase>) {
    return seedProduct(ctx.sqlite, {
      slug: "manual-item",
      sku: { deliveryType: "MANUAL", fixedDeliveryContent: null, physicalStock: null, price: 100, minBuy: 1, maxBuy: 1 },
    });
  }

  test("游客同 IP 未认领待付款满 5 笔后拒绝，换 IP 不受影响", async () => {
    const ctx = freshDb();
    const { productId, skuId } = seedManualProduct(ctx);
    for (let i = 0; i < 5; i++) {
      await createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.9" }), null);
    }
    expect(await captureRejectionCode(() =>
      createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.9" }), null),
    )).toBe("ORDER_TOO_MANY_PENDING");
    const other = await createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.10" }), null);
    expect(other.orderNo).toBeTruthy();
    // 原始 IP 不落库，只存哈希
    const row = ctx.sqlite.query("SELECT buyerIpHash FROM `order` WHERE orderNo = ?").get(other.orderNo) as { buyerIpHash: string };
    expect(row.buyerIpHash).toMatch(/^[a-f0-9]{64}$/);
  });

  test("已认领未确认满 3 笔后拒绝（哪怕未认领没满）", async () => {
    const ctx = freshDb();
    const { productId, skuId } = seedManualProduct(ctx);
    for (let i = 0; i < 3; i++) {
      const created = await createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.9" }), null);
      await claimOrderPaid(ctx.database, created.orderNo, null, "buyer@example.com");
    }
    expect(await captureRejectionCode(() =>
      createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.9" }), null),
    )).toBe("ORDER_TOO_MANY_CLAIMED_PENDING");
  });

  test("账号按 userId 计数，取消后名额释放", async () => {
    const ctx = freshDb();
    const now = Date.now();
    ctx.sqlite.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES ('buyer-1', 'Buyer', 'b1@example.com', 1, 0, ?, ?)").run(now, now);
    const { productId, skuId } = seedManualProduct(ctx);
    const created = [];
    for (let i = 0; i < 5; i++) {
      created.push(await createOrder(ctx.database, orderInput(productId, skuId, { clientIp: `203.0.113.${i}` }), "buyer-1"));
    }
    expect(await captureRejectionCode(() =>
      createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.99" }), "buyer-1"),
    )).toBe("ORDER_TOO_MANY_PENDING");
    await cancelOrderByBuyer(ctx.database, created[0]!.orderNo, "buyer-1");
    const again = await createOrder(ctx.database, orderInput(productId, skuId, { clientIp: "203.0.113.99" }), "buyer-1");
    expect(again.orderNo).toBeTruthy();
  });
});

describe("orderAccessCondition or 组合", () => {
  test("登录带邮箱能查本人账号单，也能查同邮箱游客单，查不到别人的", async () => {
    const ctx = freshDb();
    const now = Date.now();
    ctx.sqlite.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES ('buyer-1', 'Buyer', 'b1@example.com', 1, 0, ?, ?)").run(now, now);
    ctx.sqlite.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES ('buyer-2', 'Other', 'b2@example.com', 1, 0, ?, ?)").run(now, now);
    const { productId, skuId } = seedProduct(ctx.sqlite, {
      slug: "manual-item",
      sku: { deliveryType: "MANUAL", fixedDeliveryContent: null, physicalStock: null, price: 100, minBuy: 1, maxBuy: 1 },
    });
    const own = await createOrder(ctx.database, orderInput(productId, skuId, { contactValue: "b1@example.com" }), "buyer-1");
    const guest = await createOrder(ctx.database, orderInput(productId, skuId, { contactValue: "guest@example.com", clientIp: "203.0.113.1" }), null);
    const others = await createOrder(ctx.database, orderInput(productId, skuId, { contactValue: "b2@example.com" }), "buyer-2");

    // 以前带 email 查自己账号单会查不到
    expect((await getOrderForQuery(ctx.database, own.orderNo, "buyer-1", "b1@example.com"))?.orderNo).toBe(own.orderNo);
    expect((await getOrderForQuery(ctx.database, own.orderNo, "buyer-1", "unrelated@example.com"))?.orderNo).toBe(own.orderNo);
    // 登录 + 对的邮箱查游客单
    expect((await getOrderForQuery(ctx.database, guest.orderNo, "buyer-1", "guest@example.com"))?.orderNo).toBe(guest.orderNo);
    // 越权仍拦：别人的账号单、错邮箱的游客单
    expect(await getOrderForQuery(ctx.database, others.orderNo, "buyer-1", "b2@example.com")).toBeNull();
    expect(await getOrderForQuery(ctx.database, guest.orderNo, "buyer-1", "wrong@example.com")).toBeNull();
    expect(await getOrderForQuery(ctx.database, own.orderNo, null, "b1@example.com")).toBeNull();
  });
});

describe("长轮询预算与节奏", () => {
  test("挂起上限 9 秒、检查次数有界、未认领降频", () => {
    expect(ORDER_LONG_POLL_TIMEOUT_MS).toBe(9_000);
    expect(ORDER_LONG_POLL_INTERVAL_MS).toBe(200);
    expect(ORDER_LONG_POLL_UNCLAIMED_INTERVAL_MS).toBe(1_000);
    expect(ORDER_LONG_POLL_MAX_CHECKS).toBeLessThanOrEqual(45);
    expect(orderRequestLimit("LONG_POLL", false)).toBe(30);
  });

  test("未认领时约 1 秒查一次，认领后 200ms 即时感知", async () => {
    const ctx = freshDb();
    const now = Date.now();
    ctx.sqlite.query(
      `INSERT INTO "order" (orderNo, status, paymentStatus, deliveryStatus, contactType, contactValue, contactEmailNormalized,
        productNameSnapshot, unitPrice, quantity, amount, deliveryTypeSnapshot, currency, baseAmount, exchangeRate, paymentProvider, createdAt, updatedAt)
       VALUES ('ORDpoll00001', 'PENDING', 'UNPAID', 'NOT_DELIVERED', 'EMAIL', 'buyer@example.com', 'buyer@example.com',
        '商品', 100, 1, 100, 'MANUAL', 'CNY', 100, 1, 'MANUAL_QR', ?, ?)`,
    ).run(now, now);
    const before = await getOrderForQuery(ctx.database, "ORDpoll00001", null, "buyer@example.com");

    // 未认领：250ms 时状态变了，也要等到约 1 秒那次检查才返回
    const startedUnclaimed = Date.now();
    const waitingUnclaimed = waitForOrderChange(ctx.database,
      { orderNo: "ORDpoll00001", userId: null, email: "buyer@example.com", version: orderVersion(before!) });
    setTimeout(() => {
      ctx.sqlite.query(`UPDATE "order" SET buyerClaimedPaidAt = ? WHERE orderNo = 'ORDpoll00001'`).run(Date.now());
    }, 250);
    const unclaimedResult = await waitingUnclaimed;
    expect(unclaimedResult.changed).toBe(true);
    expect(Date.now() - startedUnclaimed).toBeGreaterThanOrEqual(900);

    // 已认领：200ms 节奏，确认到账很快感知
    const claimed = await getOrderForQuery(ctx.database, "ORDpoll00001", null, "buyer@example.com");
    const startedClaimed = Date.now();
    const waitingClaimed = waitForOrderChange(ctx.database,
      { orderNo: "ORDpoll00001", userId: null, email: "buyer@example.com", version: orderVersion(claimed!) });
    setTimeout(() => {
      ctx.sqlite.query(`UPDATE "order" SET status = 'PAID', paymentStatus = 'PAID' WHERE orderNo = 'ORDpoll00001'`).run();
    }, 250);
    const claimedResult = await waitingClaimed;
    expect(claimedResult.changed).toBe(true);
    expect(claimedResult.order?.paymentStatus).toBe("PAID");
    expect(Date.now() - startedClaimed).toBeLessThan(900);
  });

  test("已发货订单轻量指纹与完整订单一致，不误报变化", async () => {
    const ctx = freshDb();
    const now = Date.now();
    ctx.sqlite.query(
      `INSERT INTO "order" (orderNo, status, paymentStatus, deliveryStatus, contactType, contactValue, contactEmailNormalized,
        productNameSnapshot, unitPrice, quantity, amount, deliveryTypeSnapshot, currency, baseAmount, exchangeRate, paymentProvider, createdAt, updatedAt)
       VALUES ('ORDpoll00002', 'DELIVERED', 'PAID', 'DELIVERED', 'EMAIL', 'buyer@example.com', 'buyer@example.com',
        '商品', 100, 1, 100, 'CARD_AUTO', 'CNY', 100, 1, 'MANUAL_QR', ?, ?)`,
    ).run(now, now);
    const orderRow = ctx.sqlite.query("SELECT id FROM `order` WHERE orderNo = 'ORDpoll00002'").get() as { id: number };
    ctx.sqlite.query(
      "INSERT INTO orderDelivery (orderId, deliveryType, attemptToken, contentSnapshot, status, createdAt) VALUES (?, 'CARD', 'tok-1', ?, 'SUCCESS', ?)",
    ).run(orderRow.id, JSON.stringify(["CARD-X", "CARD-Y"]), now);
    const full = await getOrderForQuery(ctx.database, "ORDpoll00002", null, "buyer@example.com");
    const result = await waitForOrderChange(ctx.database,
      { orderNo: "ORDpoll00002", userId: null, email: "buyer@example.com", version: orderVersion(full!) },
      { timeoutMs: 300, intervalMs: 50 });
    expect(result.changed).toBe(false);
    expect(result.order?.deliveries).toEqual(["CARD-X", "CARD-Y"]);
  });
});

describe("后台订单排序与搜索", () => {
  function seedAdminOrder(ctx: ReturnType<typeof createTestDatabase>, fields: {
    orderNo: string; status: string; paymentStatus: string; deliveryStatus: string;
    claimedAt?: number | null; createdAt: number;
  }) {
    ctx.sqlite.query(
      `INSERT INTO "order" (orderNo, status, paymentStatus, deliveryStatus, contactType, buyerClaimedPaidAt,
        productNameSnapshot, unitPrice, quantity, amount, deliveryTypeSnapshot, currency, baseAmount, exchangeRate, paymentProvider, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, 'OTHER', ?, '商品', 100, 1, 100, 'MANUAL', 'CNY', 100, 1, 'MANUAL_QR', ?, ?)`,
    ).run(fields.orderNo, fields.status, fields.paymentStatus, fields.deliveryStatus, fields.claimedAt ?? null, fields.createdAt, fields.createdAt);
  }

  test("待确认 > 待发货 > 其他，各自新到旧；已发货认领单不再置顶", async () => {
    const ctx = freshDb();
    const now = Date.now();
    // 很久以前认领且已发货（旧排序会永久置顶）
    seedAdminOrder(ctx, { orderNo: "ORD00000000000000000000000000old1", status: "DELIVERED", paymentStatus: "PAID", deliveryStatus: "DELIVERED", claimedAt: now - 1000, createdAt: now - 9000 });
    seedAdminOrder(ctx, { orderNo: "ORD00000000000000000000000000pend", status: "PENDING", paymentStatus: "UNPAID", deliveryStatus: "NOT_DELIVERED", createdAt: now - 100 });
    seedAdminOrder(ctx, { orderNo: "ORD0000000000000000000000000ship1", status: "PAID", paymentStatus: "PAID", deliveryStatus: "NOT_DELIVERED", createdAt: now - 5000 });
    seedAdminOrder(ctx, { orderNo: "ORD000000000000000000000000claim1", status: "PENDING", paymentStatus: "UNPAID", deliveryStatus: "NOT_DELIVERED", claimedAt: now - 2000, createdAt: now - 8000 });
    seedAdminOrder(ctx, { orderNo: "ORD000000000000000000000000claim2", status: "PENDING", paymentStatus: "UNPAID", deliveryStatus: "NOT_DELIVERED", claimedAt: now - 3000, createdAt: now - 1000 });

    provideTelefuncContext({ env: { DB: ctx.database }, user: { id: "root" }, isAdmin: true });
    const result = await onGetAdminOrders({});
    expect(result.orders.map((o) => ["claim2", "claim1", "ship1", "pend", "old1"].find((tag) => o.orderNo.endsWith(tag)))).toEqual([
      "claim2", // 待确认，最新
      "claim1", // 待确认
      "ship1", // 待发货
      "pend", // 其他，最新
      "old1", // 其他
    ]);
  });

  test("6 位订单码后缀精确匹配，%_ 不当通配符", async () => {
    const ctx = freshDb();
    const now = Date.now();
    seedAdminOrder(ctx, { orderNo: "ORDabc12300000000000000000000zzzz", status: "PENDING", paymentStatus: "UNPAID", deliveryStatus: "NOT_DELIVERED", createdAt: now });
    seedAdminOrder(ctx, { orderNo: "ORD0000000000000000000000000abc123", status: "PENDING", paymentStatus: "UNPAID", deliveryStatus: "NOT_DELIVERED", createdAt: now });
    provideTelefuncContext({ env: { DB: ctx.database }, user: { id: "root" }, isAdmin: true });

    const byCode = await onGetAdminOrders({ query: "ABC123" });
    expect(byCode.orders.map((o) => o.orderNo)).toEqual(["ORD0000000000000000000000000abc123"]);

    const wildcard = await onGetAdminOrders({ query: "%" });
    expect(wildcard.orders).toHaveLength(0);
    const underscore = await onGetAdminOrders({ query: "abc12_" });
    expect(underscore.orders).toHaveLength(0);
  });
});

describe("商品描述净化", () => {
  test("公开读取净化存量描述与翻译描述", async () => {
    const ctx = freshDb();
    const now = Date.now();
    ctx.sqlite.query("INSERT INTO category (name, slug, status, sort, createdAt, updatedAt) VALUES ('分类', 'cat', 'ACTIVE', 0, ?, ?)").run(now, now);
    const category = ctx.sqlite.query("SELECT id FROM category WHERE slug = 'cat'").get() as { id: number };
    const translations = JSON.stringify({
      "en-US": { description: `<p onclick="evil()">Hi</p><script>alert(1)</script>` },
    });
    const { productId } = seedProduct(ctx.sqlite, {
      slug: "desc-item",
      categoryId: category.id,
      description: `<p>正常</p><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">点</a>`,
      translationsJson: translations,
      sku: { deliveryType: "MANUAL", fixedDeliveryContent: null, physicalStock: null },
    });
    expect(productId).toBeGreaterThan(0);
    const detail = await getPublicProductDetail(ctx.database, "desc-item");
    const zh = detail?.description?.["zh-CN"] ?? "";
    expect(zh).toContain("正常");
    expect(zh).not.toContain("onerror");
    expect(zh).not.toContain("javascript:");
    const en = detail?.description?.["en-US"] ?? "";
    expect(en).toContain("Hi");
    expect(en).not.toContain("onclick");
    expect(en).not.toContain("<script");
  });
});

describe("备注限长与占位邮箱出口", () => {
  test("buyerNote 服务端截断到 500 字", async () => {
    const ctx = freshDb();
    const { productId, skuId } = seedProduct(ctx.sqlite, {
      slug: "manual-item",
      sku: { deliveryType: "MANUAL", fixedDeliveryContent: null, physicalStock: null, price: 100, minBuy: 1, maxBuy: 1 },
    });
    const created = await createOrder(ctx.database,
      orderInput(productId, skuId, { buyerNote: "备".repeat(800), clientIp: "203.0.113.1" }), null);
    const row = ctx.sqlite.query("SELECT buyerNote FROM `order` WHERE orderNo = ?").get(created.orderNo) as { buyerNote: string };
    expect(row.buyerNote).toHaveLength(500);
  });

  test("管理员占位邮箱不收推送邮件，测试邮件默认收件人为空", async () => {
    const ctx = freshDb();
    const now = Date.now();
    ctx.sqlite.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES ('root', 'Root', 'root@account.local', 1, 0, ?, ?)").run(now, now);
    ctx.sqlite.query("INSERT INTO adminBootstrap (id, userId, createdAt) VALUES (1, 'root', ?)").run(now);

    const results = await dispatchPush(ctx.database, {}, {
      scene: "DELIVERY_SUCCESS",
      messageType: "ADMIN",
      variables: {},
      source: "test:placeholder-admin",
    });
    expect(results).toHaveLength(1);
    expect(results[0]?.status).toBe("SKIPPED");
    expect(results[0]?.reason).toBe("RECIPIENT_NOT_CONFIGURED");

    provideTelefuncContext({ env: { DB: ctx.database }, user: { id: "root" }, isAdmin: true });
    const providers = await onGetEmailProviders();
    expect(providers.adminEmail).toBe("");
  });
});

describe("日志脱敏", () => {
  test("captureRequest 抹 cookie/authorization 与 body 里 password", async () => {
    const snapshot = await captureRequest(new Request("https://shop.example.test/api/auth/sign-in", {
      method: "POST",
      headers: {
        cookie: "session=secret-cookie",
        authorization: "Bearer secret-token",
        "content-type": "application/json",
        "x-custom": "keep-me",
      },
      body: JSON.stringify({ email: "a@example.com", password: "hunter2", nested: { newPassword: "hunter3" } }),
    }));
    expect(snapshot.headers.cookie).toBe("[redacted]");
    expect(snapshot.headers.authorization).toBe("[redacted]");
    expect(snapshot.headers["x-custom"]).toBe("keep-me");
    expect(snapshot.body).not.toContain("hunter2");
    expect(snapshot.body).not.toContain("hunter3");
    expect(snapshot.body).toContain("a@example.com");

    const form = await captureRequest(new Request("https://shop.example.test/x", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "username=abc&password=hunter2",
    }));
    expect(form.body).not.toContain("hunter2");
    expect(form.body).toContain("username=abc");
  });
});

describe("限流 IP 维度与 Better Auth 存储", () => {
  test("账号请求叠加 IP 计数：换账号也绕不过 IP 上限", async () => {
    const ctx = freshDb();
    const ipLimit = orderRequestIpLimit("RESUME");
    expect(ipLimit).toBeGreaterThan(orderRequestLimit("RESUME", true));
    // 两个账号各用满账号额度（10），IP 累计到上限 20
    for (const userId of ["user-a", "user-b"]) {
      for (let i = 0; i < orderRequestLimit("RESUME", true); i++) {
        await enforceOrderRequestRateLimit(ctx.database, { action: "RESUME", userId, clientIp: "203.0.113.7" });
      }
    }
    // 第三个账号同 IP：账号额度没用过，仍被 IP 维度拦
    expect(await captureRejectionCode(() =>
      enforceOrderRequestRateLimit(ctx.database, { action: "RESUME", userId: "user-c", clientIp: "203.0.113.7" }),
    )).toBe("ORDER_QUERY_RATE_LIMITED");
    // 换 IP 正常
    await enforceOrderRequestRateLimit(ctx.database, { action: "RESUME", userId: "user-c", clientIp: "203.0.113.8" });
  });

  test("Better Auth customStorage consume 原子计数、超限给 retryAfter、窗口过期重置", async () => {
    const ctx = freshDb();
    let now = 1_700_000_000_000;
    const storage = createBetterAuthRateLimitStorage(ctx.database, () => now);
    const rule = { window: 10, max: 3 };
    expect((await storage.consume("1.2.3.4|/sign-in/email", rule)).allowed).toBe(true);
    expect((await storage.consume("1.2.3.4|/sign-in/email", rule)).allowed).toBe(true);
    expect((await storage.consume("1.2.3.4|/sign-in/email", rule)).allowed).toBe(true);
    const blocked = await storage.consume("1.2.3.4|/sign-in/email", rule);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBeGreaterThan(0);
    expect(blocked.retryAfter).toBeLessThanOrEqual(10);
    // 别的 IP 不受影响；原始 IP 不落库
    expect((await storage.consume("5.6.7.8|/sign-in/email", rule)).allowed).toBe(true);
    const rows = ctx.sqlite.query("SELECT keyHash FROM orderRequestRateLimit").all() as Array<{ keyHash: string }>;
    expect(rows.every((r) => /^[a-f0-9]{64}$/.test(r.keyHash))).toBe(true);
    // 窗口过期后重置
    now += 11_000;
    expect((await storage.consume("1.2.3.4|/sign-in/email", rule)).allowed).toBe(true);
  });
});
