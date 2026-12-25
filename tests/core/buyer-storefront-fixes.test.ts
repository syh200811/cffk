import assert from "node:assert/strict";
// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { describe, expect, test } from "bun:test";
import { getPublicCatalog } from "../../server/catalog/public.ts";
import { claimOrderPaid } from "../../server/order/service.ts";
import { PaymentFlowService } from "../../server/payment/flow-service.ts";
import { captureRejectionCode } from "../helpers/assertions.ts";
import { seedProduct, seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";

const QR_IMAGE = "data:image/png;base64,iVBORw0KGgo=";

function seedCategory(sqlite: ReturnType<typeof createTestDatabase>["sqlite"]) {
  const now = Date.now();
  sqlite.query("INSERT INTO category (name, slug, status, sort, createdAt, updatedAt) VALUES ('分类', 'cat', 'ACTIVE', 0, ?, ?)").run(now, now);
  return (sqlite.query("SELECT id FROM category WHERE slug = 'cat'").get() as { id: number }).id;
}

function addSku(
  sqlite: ReturnType<typeof createTestDatabase>["sqlite"],
  productId: number,
  sku: { name: string; price: number; physicalStock: number | null; sort: number; deliveryType?: string },
) {
  const now = Date.now();
  sqlite
    .query(
      `INSERT INTO productSku (productId, name, price, status, fulfillmentSource, deliveryType, fixedDeliveryContent, physicalStock, minBuy, maxBuy, sort, translationsJson, createdAt, updatedAt)
       VALUES (?, ?, ?, 'ACTIVE', 'LOCAL', ?, NULL, ?, 1, 10, ?, NULL, ?, ?)`,
    )
    .run(productId, sku.name, sku.price, sku.deliveryType ?? "MANUAL", sku.physicalStock, sku.sort, now, now);
}

describe("buyer storefront fixes", () => {
  test("resume refuses an order the buyer already declared paid, so no second QR is handed out", async () => {
    const context = createTestDatabase();
    try {
      seedSiteSettings(context.sqlite, { siteUrl: "https://shop.example.com" });
      const now = Date.now();
      context.sqlite
        .query("INSERT INTO paymentProvider (provider, instanceKey, name, displayName, isEnabled, sort, configJson, createdAt, updatedAt) VALUES ('MANUAL_QR', 'manual_qr_main', '个人收款码', '支付宝/微信扫码', 1, 10, ?, ?, ?)")
        .run(JSON.stringify({
          schemaVersion: 1,
          channels: ["alipay", "wxpay"],
          alipayQrImage: QR_IMAGE,
          wxpayQrImage: "https://cdn.example.com/wxpay-qr.png",
          notice: "",
          returnUrl: "/payment-result",
        }), now, now);
      const provider = context.sqlite.query("SELECT id FROM paymentProvider WHERE instanceKey = 'manual_qr_main'").get() as { id: number };
      const { productId, skuId } = seedProduct(context.sqlite, {
        name: "测试商品",
        slug: "claimed-resume-product",
        sku: { price: 7800, fixedDeliveryContent: "TEST-0001" },
      });
      const flow = new PaymentFlowService(context.database);
      const created = await flow.create({
        productId,
        productSkuId: skuId,
        quantity: 1,
        paymentProviderId: provider.id,
        paymentChannel: "alipay",
        contactType: "EMAIL",
        contactValue: "buyer@example.com",
      }, null, "zh-CN");

      // Before claiming, resume still re-renders the payment QR.
      const resumed = await flow.resume(created.orderNo, null, "buyer@example.com", "zh-CN");
      expect(resumed.payment?.mode).toBe("qr");

      await claimOrderPaid(context.database, created.orderNo, null, "buyer@example.com");
      assert.equal(
        await captureRejectionCode(() => flow.resume(created.orderNo, null, "buyer@example.com", "zh-CN")),
        "ORDER_CLAIMED_PAID",
      );
    } finally {
      context.close();
    }
  });

  test("homepage card aggregates multi-SKU stock (summed, any unlimited wins) and shows the cheapest price", async () => {
    const context = createTestDatabase();
    try {
      seedSiteSettings(context.sqlite, { siteName: "Shop", currency: "CNY", exchangeRate: 1 });
      const categoryId = seedCategory(context.sqlite);

      // Primary SKU is pricier and nearly sold out; the cheaper SKU has stock.
      const summed = seedProduct(context.sqlite, {
        categoryId,
        name: "多规格商品",
        slug: "multi-sku-summed",
        sku: { name: "贵规格", price: 5000, deliveryType: "MANUAL", physicalStock: 3, maxBuy: 10, sort: 0 },
      });
      addSku(context.sqlite, summed.productId, { name: "便宜规格", price: 3000, physicalStock: 4, sort: 1 });

      // One unlimited SKU makes the whole card unlimited, price still cheapest.
      const unlimited = seedProduct(context.sqlite, {
        categoryId,
        name: "含不限量规格",
        slug: "multi-sku-unlimited",
        sku: { name: "限量规格", price: 2000, deliveryType: "MANUAL", physicalStock: 5, maxBuy: 10, sort: 0 },
      });
      addSku(context.sqlite, unlimited.productId, { name: "不限量规格", price: 9000, physicalStock: null, sort: 1 });

      const catalog = await getPublicCatalog(context.database);
      const summedCard = catalog.products.find((product) => product.id === summed.productId);
      expect(summedCard?.priceMinor).toBe(3000);
      expect(summedCard?.availableStock).toBe(7);

      const unlimitedCard = catalog.products.find((product) => product.id === unlimited.productId);
      expect(unlimitedCard?.priceMinor).toBe(2000);
      expect(unlimitedCard?.availableStock).toBeNull();
    } finally {
      context.close();
    }
  });
});
