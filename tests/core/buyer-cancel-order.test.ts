// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { describe, expect, test } from "bun:test";
import { ORDER_PAYMENT_TIMEOUT_MS, canBuyerCancelOrder, orderAutoCloseRemainingMs } from "../../lib/order-state.ts";
import { PaymentFlowService } from "../../server/payment/flow-service.ts";
import { cancelOrderByBuyer, claimOrderPaid, closeExpiredPendingOrders, getOrderForQuery } from "../../server/order/service.ts";
import { seedProduct, seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";

const QR_IMAGE = "data:image/png;base64,iVBORw0KGgo=";

function fixture() {
  const context = createTestDatabase();
  const now = Date.now();
  seedSiteSettings(context.sqlite, { siteUrl: "https://shop.example.com" });
  context.sqlite
    .query("INSERT INTO paymentProvider (provider, instanceKey, name, displayName, isEnabled, sort, configJson, createdAt, updatedAt) VALUES ('MANUAL_QR', 'manual_qr_main', '个人收款码', '支付宝/微信扫码', 1, 10, ?, ?, ?)")
    .run(JSON.stringify({ schemaVersion: 1, channels: ["alipay", "wxpay"], alipayQrImage: QR_IMAGE, wxpayQrImage: QR_IMAGE, notice: "", returnUrl: "/payment-result" }), now, now);
  const provider = context.sqlite.query("SELECT id FROM paymentProvider WHERE instanceKey = 'manual_qr_main'").get() as { id: number };
  const { productId, skuId } = seedProduct(context.sqlite, {
    name: "测试商品",
    slug: "cancel-product",
    sku: { price: 600, deliveryType: "MANUAL", physicalStock: 5, maxBuy: 10 },
  });
  context.sqlite.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES ('buyer-1', 'Buyer', 'buyer1@example.com', 1, 0, ?, ?)").run(now, now);
  context.sqlite.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES ('buyer-2', 'Other', 'buyer2@example.com', 1, 0, ?, ?)").run(now, now);
  return { context, providerId: provider.id, productId, skuId };
}

async function createOrder(f: ReturnType<typeof fixture>, ownerUserId: string | null, email?: string) {
  return new PaymentFlowService(f.context.database).create({
    productId: f.productId,
    productSkuId: f.skuId,
    quantity: 2,
    paymentProviderId: f.providerId,
    paymentChannel: "alipay",
    contactType: "EMAIL",
    contactValue: email,
  }, ownerUserId, "zh-CN");
}

function stock(f: ReturnType<typeof fixture>) {
  return (f.context.sqlite.query("SELECT physicalStock FROM productSku WHERE id = ?").get(f.skuId) as { physicalStock: number }).physicalStock;
}

describe("buyer cancel order", () => {
  test("timeout is 5 minutes and countdown math follows it", () => {
    expect(ORDER_PAYMENT_TIMEOUT_MS).toBe(5 * 60 * 1000);
    const created = 1_000_000;
    expect(orderAutoCloseRemainingMs(created, created)).toBe(5 * 60 * 1000);
    expect(orderAutoCloseRemainingMs(created, created + 4 * 60 * 1000)).toBe(60 * 1000);
    expect(canBuyerCancelOrder({ status: "PENDING", paymentStatus: "UNPAID", buyerClaimedPaidAt: null })).toBe(true);
    expect(canBuyerCancelOrder({ status: "PENDING", paymentStatus: "UNPAID", buyerClaimedPaidAt: new Date() })).toBe(false);
    expect(canBuyerCancelOrder({ status: "PAID", paymentStatus: "PAID" })).toBe(false);
  });

  test("guest cancels unpaid order: closed, cancelledAt set, stock released exactly once, repeat cancel idempotent", async () => {
    const f = fixture();
    try {
      const created = await createOrder(f, null, "guest@example.com");
      expect(stock(f)).toBe(3);

      const cancelled = await cancelOrderByBuyer(f.context.database, created.orderNo, null, "guest@example.com");
      expect(cancelled.cancelledAt).toBeInstanceOf(Date);
      expect(stock(f)).toBe(5);

      const queried = await getOrderForQuery(f.context.database, created.orderNo, null, "guest@example.com");
      expect(queried?.status).toBe("CLOSED");
      expect(queried?.cancelledAt).not.toBeNull();

      // Repeat cancel succeeds without releasing stock again.
      const again = await cancelOrderByBuyer(f.context.database, created.orderNo, null, "guest@example.com");
      expect(again.cancelledAt.getTime()).toBe(cancelled.cancelledAt.getTime());
      expect(stock(f)).toBe(5);

      // Timeout cleanup afterwards must not release stock a second time.
      const cleanup = await closeExpiredPendingOrders(f.context.database, new Date(Date.now() + 60 * 1000));
      expect(cleanup.closed).toBe(0);
      expect(stock(f)).toBe(5);
    } finally {
      f.context.close();
    }
  });

  test("claimed-paid orders cannot self-cancel and keep their stock reserved", async () => {
    const f = fixture();
    try {
      const created = await createOrder(f, null, "claimed@example.com");
      await claimOrderPaid(f.context.database, created.orderNo, null, "claimed@example.com");
      await expect(cancelOrderByBuyer(f.context.database, created.orderNo, null, "claimed@example.com"))
        .rejects.toThrow("ORDER_CLAIMED_PAID_CANNOT_CANCEL");
      const row = f.context.sqlite.query("SELECT status, cancelledAt FROM `order` WHERE orderNo = ?").get(created.orderNo) as { status: string; cancelledAt: number | null };
      expect(row.status).toBe("PENDING");
      expect(row.cancelledAt).toBeNull();
      expect(stock(f)).toBe(3);
    } finally {
      f.context.close();
    }
  });

  test("nobody can cancel someone else's order", async () => {
    const f = fixture();
    try {
      const guestOrder = await createOrder(f, null, "owner@example.com");
      await expect(cancelOrderByBuyer(f.context.database, guestOrder.orderNo, null, "stranger@example.com"))
        .rejects.toThrow("ORDER_NOT_FOUND");

      const accountOrder = await createOrder(f, "buyer-1");
      await expect(cancelOrderByBuyer(f.context.database, accountOrder.orderNo, "buyer-2"))
        .rejects.toThrow("ORDER_NOT_FOUND");
      await expect(cancelOrderByBuyer(f.context.database, accountOrder.orderNo, null))
        .rejects.toThrow("ORDER_NOT_FOUND");

      // The owner can cancel their own account order.
      const cancelled = await cancelOrderByBuyer(f.context.database, accountOrder.orderNo, "buyer-1");
      expect(cancelled.cancelledAt).toBeInstanceOf(Date);
      const row = f.context.sqlite.query("SELECT status FROM `order` WHERE orderNo = ?").get(guestOrder.orderNo) as { status: string };
      expect(row.status).toBe("PENDING");
    } finally {
      f.context.close();
    }
  });

  test("unpaid orders auto-close at 5 minutes; claimed orders still survive until 24h after claim", async () => {
    const f = fixture();
    try {
      const unclaimed = await createOrder(f, null, "slow@example.com");
      const claimed = await createOrder(f, null, "paid@example.com");
      await claimOrderPaid(f.context.database, claimed.orderNo, null, "paid@example.com");

      const now = Date.now();
      // Both orders created 6 minutes ago; claim was 1 minute ago.
      f.context.sqlite.query("UPDATE `order` SET createdAt = ?").run(now - 6 * 60 * 1000);
      f.context.sqlite.query("UPDATE `order` SET buyerClaimedPaidAt = ? WHERE orderNo = ?").run(now - 60 * 1000, claimed.orderNo);

      const cutoff = new Date(now - ORDER_PAYMENT_TIMEOUT_MS);
      const result = await closeExpiredPendingOrders(f.context.database, cutoff);
      expect(result.closed).toBe(1);
      const rows = f.context.sqlite.query("SELECT orderNo, status, cancelledAt FROM `order`").all() as Array<{ orderNo: string; status: string; cancelledAt: number | null }>;
      expect(rows.find((row) => row.orderNo === unclaimed.orderNo)?.status).toBe("CLOSED");
      expect(rows.find((row) => row.orderNo === unclaimed.orderNo)?.cancelledAt).toBeNull();
      expect(rows.find((row) => row.orderNo === claimed.orderNo)?.status).toBe("PENDING");

      // Claim older than 24h: finally auto-closes.
      f.context.sqlite.query("UPDATE `order` SET buyerClaimedPaidAt = ? WHERE orderNo = ?").run(now - 25 * 60 * 60 * 1000, claimed.orderNo);
      const later = await closeExpiredPendingOrders(f.context.database, cutoff);
      expect(later.closed).toBe(1);
    } finally {
      f.context.close();
    }
  });
});
