// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { describe, expect, test } from "bun:test";
import { isOrderShortCode, manualQrShortCode } from "../../lib/manual-qr.ts";
import { orderRequestLimit } from "../../server/order/rate-limit.ts";
import { waitForOrderChange } from "../../server/order/long-poll.ts";
import { getOrderForQuery } from "../../server/order/service.ts";
import { seedProduct, seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";
import { PaymentFlowService } from "../../server/payment/flow-service.ts";

const QR_IMAGE = "data:image/png;base64,iVBORw0KGgo=";

function fixture() {
  const context = createTestDatabase();
  const now = Date.now();
  seedSiteSettings(context.sqlite, { siteUrl: "https://shop.example.com" });
  context.sqlite
    .query("INSERT INTO paymentProvider (provider, instanceKey, name, displayName, isEnabled, sort, configJson, createdAt, updatedAt) VALUES ('MANUAL_QR', 'manual_qr_main', '个人收款码', '支付宝/微信扫码', 1, 10, ?, ?, ?)")
    .run(JSON.stringify({ schemaVersion: 1, channels: ["alipay"], alipayQrImage: QR_IMAGE, wxpayQrImage: QR_IMAGE, notice: "", returnUrl: "/payment-result" }), now, now);
  const provider = context.sqlite.query("SELECT id FROM paymentProvider WHERE instanceKey = 'manual_qr_main'").get() as { id: number };
  const { productId, skuId } = seedProduct(context.sqlite, {
    name: "测试商品",
    slug: "short-code-product",
    sku: { price: 600, deliveryType: "MANUAL", physicalStock: 5, maxBuy: 10 },
  });
  context.sqlite.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES ('buyer-1', 'Buyer', 'buyer1@example.com', 1, 0, ?, ?)").run(now, now);
  return { context, providerId: provider.id, productId, skuId };
}

async function createOrder(f: ReturnType<typeof fixture>, ownerUserId: string | null, email?: string) {
  return new PaymentFlowService(f.context.database).create({
    productId: f.productId,
    productSkuId: f.skuId,
    quantity: 1,
    paymentProviderId: f.providerId,
    paymentChannel: "alipay",
    contactType: "EMAIL",
    contactValue: email,
  }, ownerUserId, "zh-CN");
}

describe("order short code lookup", () => {
  test("short code shape is 6 hex chars", () => {
    expect(isOrderShortCode("123456")).toBe(true);
    expect(isOrderShortCode("ab12cd")).toBe(true);
    expect(isOrderShortCode("ORD123")).toBe(false);
    expect(isOrderShortCode("19138")).toBe(false);
    expect(orderRequestLimit("QUERY_SHORT_CODE", false)).toBe(15);
    expect(orderRequestLimit("QUERY_SHORT_CODE", true)).toBe(30);
  });

  test("guest finds account order by 6-char code without login or email", async () => {
    const f = fixture();
    try {
      const created = await createOrder(f, "buyer-1");
      const code = manualQrShortCode(created.orderNo);
      const found = await getOrderForQuery(f.context.database, code, null);
      expect(found?.orderNo).toBe(created.orderNo);
      expect(found?.shortCode).toBe(code);
      // lowercase also works
      expect((await getOrderForQuery(f.context.database, code.toLowerCase(), null))?.orderNo).toBe(created.orderNo);
      // logged-in other user also finds it by code
      expect((await getOrderForQuery(f.context.database, code, "someone-else"))?.orderNo).toBe(created.orderNo);
      // wrong code finds nothing
      const wrong = code === "000000" ? "111111" : "000000";
      expect(await getOrderForQuery(f.context.database, wrong, null)).toBeNull();
      // full order number still requires access
      expect(await getOrderForQuery(f.context.database, created.orderNo, null)).toBeNull();
      expect((await getOrderForQuery(f.context.database, created.orderNo, "buyer-1"))?.orderNo).toBe(created.orderNo);
    } finally {
      f.context.close();
    }
  });

  test("guest order with email is found by code; long poll resolves code too", async () => {
    const f = fixture();
    try {
      const created = await createOrder(f, null, "guest@example.com");
      const code = manualQrShortCode(created.orderNo);
      expect((await getOrderForQuery(f.context.database, code, null))?.orderNo).toBe(created.orderNo);
      const polled = await waitForOrderChange(
        f.context.database,
        { orderNo: code, userId: null, version: "stale" },
        { timeoutMs: 50, intervalMs: 10 },
      );
      expect(polled.order?.orderNo).toBe(created.orderNo);
    } finally {
      f.context.close();
    }
  });
});
