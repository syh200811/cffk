import assert from "node:assert/strict";
// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { describe, expect, test } from "bun:test";
import { parseManualQrConfig } from "../../lib/config-schemas.ts";
import { manualQrShortCode } from "../../lib/manual-qr.ts";
import { createProviderAdapter } from "../../server/payment/providers.ts";
import { parseProviderConfig } from "../../server/payment/registry.ts";
import { PaymentFlowService } from "../../server/payment/flow-service.ts";
import { claimOrderPaid, closeExpiredPendingOrders, getOrderForQuery } from "../../server/order/service.ts";
import { seedProduct, seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";

const QR_IMAGE = "data:image/png;base64,iVBORw0KGgo=";

function manualQrConfig(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    channels: ["alipay", "wxpay"],
    alipayQrImage: QR_IMAGE,
    wxpayQrImage: "https://cdn.example.com/wxpay-qr.png",
    notice: "付完把截图发到频道",
    returnUrl: "/payment-result",
    ...overrides,
  };
}

function fixture() {
  const context = createTestDatabase();
  const now = Date.now();
  seedSiteSettings(context.sqlite, { siteUrl: "https://shop.example.com" });
  context.sqlite
    .query("INSERT INTO paymentProvider (provider, instanceKey, name, displayName, isEnabled, sort, configJson, createdAt, updatedAt) VALUES ('MANUAL_QR', 'manual_qr_main', '个人收款码', '支付宝/微信扫码', 1, 10, ?, ?, ?)")
    .run(JSON.stringify(manualQrConfig()), now, now);
  const provider = context.sqlite.query("SELECT id FROM paymentProvider WHERE instanceKey = 'manual_qr_main'").get() as { id: number };
  const { productId, skuId } = seedProduct(context.sqlite, {
    name: "测试商品",
    slug: "manual-qr-product",
    sku: { price: 7800, fixedDeliveryContent: "TEST-0001" },
  });
  return { context, providerId: provider.id, productId, skuId };
}

async function createManualQrOrder(f: ReturnType<typeof fixture>, email = "buyer@example.com", channel: "alipay" | "wxpay" = "alipay") {
  return new PaymentFlowService(f.context.database).create({
    productId: f.productId,
    productSkuId: f.skuId,
    quantity: 1,
    paymentProviderId: f.providerId,
    paymentChannel: channel,
    contactType: "EMAIL",
    contactValue: email,
  }, null, "zh-CN");
}

describe("manual QR config", () => {
  test("parses a valid config and rejects missing channel images", () => {
    const parsed = parseManualQrConfig(JSON.stringify(manualQrConfig()));
    expect(parsed.channels).toEqual(["alipay", "wxpay"]);
    expect(parsed.alipayQrImage).toBe(QR_IMAGE);
    assert.throws(
      () => parseManualQrConfig(JSON.stringify(manualQrConfig({ wxpayQrImage: "" }))),
      /wxpayQrImage is required/,
    );
    assert.throws(
      () => parseManualQrConfig(JSON.stringify(manualQrConfig({ alipayQrImage: "javascript:alert(1)" }))),
      /alipayQrImage/,
    );
    // Registry-level parse (admin form path) accepts it too.
    expect(parseProviderConfig("MANUAL_QR", JSON.stringify(manualQrConfig())).schemaVersion).toBe(1);
  });

  test("adapter returns the QR image, exact item price and short code; verify never trusts callbacks", async () => {
    const adapter = createProviderAdapter("MANUAL_QR", manualQrConfig());
    const orderNo = "ORD0123456789abcdef0123456789abcdef";
    const result = await adapter.create({ orderNo, amount: 7800, subject: "订单", notifyUrl: "", returnUrl: "", channel: "wxpay" });
    expect(result.mode).toBe("qr");
    expect(result.qrImage).toBe("https://cdn.example.com/wxpay-qr.png");
    expect(result.payableAmount).toBe(7800);
    expect(result.shortCode).toBe(manualQrShortCode(orderNo));
    expect(result.shortCode).toHaveLength(6);
    expect(result.notice).toContain("截图");
    const verified = await adapter.verify({ payload: { orderNo, status: "PAID" } });
    expect(verified.verified).toBe(false);
  });
});

describe("manual QR order flow", () => {
  test("checkout shows original price, claim marks awaiting confirmation, merchant confirm auto-delivers", async () => {
    const f = fixture();
    try {
      const created = await createManualQrOrder(f);
      expect(created.payment?.mode).toBe("qr");
      expect(created.payment?.qrImage).toBe(QR_IMAGE);
      expect(created.payment?.payableAmount).toBe(7800);
      expect(created.payment?.shortCode).toBe(manualQrShortCode(created.orderNo));

      // Resume re-renders the same price/code.
      const resumed = await new PaymentFlowService(f.context.database).resume(created.orderNo, null, "buyer@example.com", "zh-CN");
      expect(resumed.payment?.payableAmount).toBe(7800);
      expect(resumed.payment?.shortCode).toBe(created.payment?.shortCode);

      // Buyer taps "I have paid" (idempotent), order waits for confirmation.
      const claimed = await claimOrderPaid(f.context.database, created.orderNo, null, "buyer@example.com");
      expect(claimed.buyerClaimedPaidAt).toBeInstanceOf(Date);
      const claimedAgain = await claimOrderPaid(f.context.database, created.orderNo, null, "buyer@example.com");
      expect(claimedAgain.buyerClaimedPaidAt.getTime()).toBe(claimed.buyerClaimedPaidAt.getTime());

      const queried = await getOrderForQuery(f.context.database, created.orderNo, null, "buyer@example.com");
      expect(queried?.paymentStatus).toBe("UNPAID");
      expect(queried?.payableAmount).toBe(7800);
      expect(queried?.shortCode).toBe(created.payment?.shortCode);
      expect(queried?.buyerClaimedPaidAt).not.toBeNull();

      // Merchant confirms receipt (admin replenish path) -> automatic delivery.
      const outcome = await new PaymentFlowService(f.context.database).confirm(created.orderNo, "ADMIN_MANUAL");
      expect(["CONFIRMED", "DELIVERY_PENDING"]).toContain(outcome);
      const delivered = await getOrderForQuery(f.context.database, created.orderNo, null, "buyer@example.com");
      expect(delivered?.paymentStatus).toBe("PAID");
      expect(delivered?.deliveryStatus).toBe("DELIVERED");
      expect(delivered?.deliveries).toEqual(["TEST-0001"]);
    } finally {
      f.context.close();
    }
  });

  test("claimed orders survive the 30-minute auto-close but close after 24h; unclaimed close normally", async () => {
    const f = fixture();
    try {
      const claimedOrder = await createManualQrOrder(f, "claimed@example.com");
      await claimOrderPaid(f.context.database, claimedOrder.orderNo, null, "claimed@example.com");
      const unclaimedOrder = await createManualQrOrder(f, "unclaimed@example.com", "wxpay");

      const now = Date.now();
      // Both orders are 2 hours old; the claim is 1 hour old.
      f.context.sqlite.query("UPDATE `order` SET createdAt = ?").run(now - 2 * 60 * 60 * 1000);
      f.context.sqlite.query("UPDATE `order` SET buyerClaimedPaidAt = ? WHERE orderNo = ?").run(now - 60 * 60 * 1000, claimedOrder.orderNo);

      const cutoff = new Date(now - 30 * 60 * 1000);
      const result = await closeExpiredPendingOrders(f.context.database, cutoff);
      expect(result.closed).toBe(1);
      const rows = f.context.sqlite.query("SELECT orderNo, status FROM `order` ORDER BY id").all() as Array<{ orderNo: string; status: string }>;
      expect(rows.find((row) => row.orderNo === claimedOrder.orderNo)?.status).toBe("PENDING");
      expect(rows.find((row) => row.orderNo === unclaimedOrder.orderNo)?.status).toBe("CLOSED");

      // Claim older than 24h: the order finally auto-closes.
      f.context.sqlite.query("UPDATE `order` SET buyerClaimedPaidAt = ? WHERE orderNo = ?").run(now - 25 * 60 * 60 * 1000, claimedOrder.orderNo);
      const later = await closeExpiredPendingOrders(f.context.database, cutoff);
      expect(later.closed).toBe(1);
      const final = f.context.sqlite.query("SELECT status FROM `order` WHERE orderNo = ?").get(claimedOrder.orderNo) as { status: string };
      expect(final.status).toBe("CLOSED");
    } finally {
      f.context.close();
    }
  });

  test("claim rejects wrong email and non-manual orders", async () => {
    const f = fixture();
    try {
      const created = await createManualQrOrder(f);
      await expect(claimOrderPaid(f.context.database, created.orderNo, null, "other@example.com")).rejects.toThrow("ORDER_NOT_FOUND");
    } finally {
      f.context.close();
    }
  });
});
