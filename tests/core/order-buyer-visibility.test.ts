// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { describe, expect, test } from "bun:test";
import { manualQrShortCode } from "../../lib/manual-qr.ts";
import { waitForOrderChange } from "../../server/order/long-poll.ts";
import { getOrderForQuery } from "../../server/order/service.ts";
import { orderNoSearchCondition } from "../../server/order/admin.telefunc.ts";
import { createDrizzleDb } from "../../database/drizzle/index.ts";
import { order } from "../../database/drizzle/schema.ts";
import { seedProduct, seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";
import { PaymentFlowService } from "../../server/payment/flow-service.ts";

const QR_IMAGE = "data:image/png;base64,iVBORw0KGgo=";
const DAY = 24 * 60 * 60 * 1000;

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
    slug: "visibility-product",
    sku: { price: 600, deliveryType: "MANUAL", physicalStock: 5, maxBuy: 10 },
  });
  context.sqlite.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES ('buyer-1', 'Buyer', 'buyer1@example.com', 1, 0, ?, ?)").run(now, now);
  return { context, providerId: provider.id, productId, skuId };
}

async function createOrder(f: ReturnType<typeof fixture>, ageDays: number) {
  const created = await new PaymentFlowService(f.context.database).create({
    productId: f.productId,
    productSkuId: f.skuId,
    quantity: 1,
    paymentProviderId: f.providerId,
    paymentChannel: "alipay",
    contactType: "EMAIL",
    contactValue: "guest@example.com",
  }, "buyer-1", "zh-CN");
  const createdAt = Date.now() - ageDays * DAY;
  f.context.sqlite.query("UPDATE `order` SET createdAt = ? WHERE orderNo = ?").run(createdAt, created.orderNo);
  return created;
}

describe("buyer order visibility window (30 days)", () => {
  test("29-day order is findable by code and full order number", async () => {
    const f = fixture();
    try {
      const created = await createOrder(f, 29);
      const code = manualQrShortCode(created.orderNo);
      expect((await getOrderForQuery(f.context.database, code, null))?.orderNo).toBe(created.orderNo);
      expect((await getOrderForQuery(f.context.database, created.orderNo, "buyer-1"))?.orderNo).toBe(created.orderNo);
    } finally {
      f.context.close();
    }
  });

  test("31-day order looks not-found to buyers but stays in admin search and the database", async () => {
    const f = fixture();
    try {
      const created = await createOrder(f, 31);
      const code = manualQrShortCode(created.orderNo);
      // Short code, full order number (owner and guest email), long poll:
      // all answer exactly like a wrong code.
      expect(await getOrderForQuery(f.context.database, code, null)).toBeNull();
      expect(await getOrderForQuery(f.context.database, created.orderNo, "buyer-1")).toBeNull();
      expect(await getOrderForQuery(f.context.database, created.orderNo, null, "guest@example.com")).toBeNull();
      const polled = await waitForOrderChange(
        f.context.database,
        { orderNo: code, userId: null, version: "stale" },
        { timeoutMs: 50, intervalMs: 10 },
      );
      expect(polled.order).toBeNull();

      // Nothing was deleted, and the admin order search (no date cutoff)
      // still finds it.
      const rows = f.context.sqlite.query("SELECT COUNT(*) AS n FROM `order` WHERE orderNo = ?").get(created.orderNo) as { n: number };
      expect(rows.n).toBe(1);
      const adminRows = await createDrizzleDb(f.context.database)
        .select({ orderNo: order.orderNo })
        .from(order)
        .where(orderNoSearchCondition(code));
      expect(adminRows.map((row) => row.orderNo)).toEqual([created.orderNo]);
    } finally {
      f.context.close();
    }
  });
});
