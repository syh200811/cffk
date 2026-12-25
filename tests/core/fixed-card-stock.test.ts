// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { afterEach, describe, expect, test } from "bun:test";
import { provideTelefuncContext } from "telefunc";

import { onGetProductAdminDetail, onSaveProduct, onSaveProductSku } from "../../server/catalog/admin.telefunc.ts";
import { getPublicCatalog, getPublicProductDetail } from "../../server/catalog/public.ts";
import { createOrder } from "../../server/order/service.ts";
import { invalidateSiteSettings } from "../../server/site/public-settings.ts";
import { captureRejectionCode } from "../helpers/assertions.ts";
import { seedProduct, seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";

const databases: Array<ReturnType<typeof createTestDatabase>> = [];
afterEach(() => {
  while (databases.length) databases.pop()!.close();
});

function createContext() {
  const ctx = createTestDatabase();
  databases.push(ctx);
  seedSiteSettings(ctx.sqlite, { siteName: "Stock Shop", currency: "CNY", exchangeRate: 1 });
  invalidateSiteSettings(ctx.database);
  const now = Date.now();
  ctx.sqlite.query("INSERT INTO category (name, slug, status, sort, createdAt, updatedAt) VALUES ('分类', 'cat', 'ACTIVE', 0, ?, ?)").run(now, now);
  const category = ctx.sqlite.query("SELECT id FROM category WHERE slug = 'cat'").get() as { id: number };
  provideTelefuncContext({ env: { DB: ctx.database }, user: { id: "root" }, isAdmin: true });
  return { ...ctx, categoryId: category.id };
}

function stockOf(ctx: ReturnType<typeof createContext>, skuId: number) {
  return (ctx.sqlite.query("SELECT physicalStock FROM productSku WHERE id = ?").get(skuId) as { physicalStock: number | null }).physicalStock;
}

async function order(ctx: ReturnType<typeof createContext>, productId: number, skuId: number, email: string) {
  return createOrder(ctx.database, {
    productId,
    productSkuId: skuId,
    quantity: 1,
    paymentProvider: "ALIPAY",
    contactType: "EMAIL",
    contactValue: email,
  }, null);
}

describe("FIXED_CARD stock", () => {
  test("saves optional stock, exposes it publicly, deducts per order and blocks when sold out", async () => {
    const ctx = createContext();
    const saved = await onSaveProduct({
      categoryId: ctx.categoryId,
      name: "限量固定商品",
      slug: "fixed-stock",
      description: "<p>详情</p>",
      status: "ACTIVE",
      sort: 0,
      deliveryType: "FIXED_CARD",
      skus: [{
        name: "默认",
        price: "10.00",
        status: "ACTIVE",
        deliveryType: "FIXED_CARD",
        fixedDeliveryContent: "KEY",
        physicalStock: 2,
        minBuy: 1,
        maxBuy: 1,
        sort: 0,
      }],
    });
    const detail = await onGetProductAdminDetail({ id: saved.id });
    expect(detail.skus[0]?.physicalStock).toBe(2);
    const skuId = detail.skus[0]!.id;

    // Display data: catalog + product detail carry the numeric stock.
    expect((await getPublicCatalog(ctx.database)).products.find((p) => p.id === saved.id)?.availableStock).toBe(2);
    expect((await getPublicProductDetail(ctx.database, "fixed-stock"))?.availableStock).toBe(2);

    await order(ctx, saved.id, skuId, "a@example.com");
    expect(stockOf(ctx, skuId)).toBe(1);
    await order(ctx, saved.id, skuId, "b@example.com");
    expect(stockOf(ctx, skuId)).toBe(0);
    expect((await getPublicCatalog(ctx.database)).products.find((p) => p.id === saved.id)?.availableStock).toBe(0);

    const code = await captureRejectionCode(() => order(ctx, saved.id, skuId, "c@example.com"));
    expect(code).toBe("PRODUCT_STOCK_NOT_ENOUGH");
    expect(stockOf(ctx, skuId)).toBe(0);
  });

  test("null stock means unlimited and SKU-level save can set and clear it", async () => {
    const ctx = createContext();
    const { productId, skuId } = seedProduct(ctx.sqlite, {
      categoryId: ctx.categoryId,
      slug: "fixed-unlimited",
      name: "不限量固定商品",
      sku: { price: 1000, deliveryType: "FIXED_CARD", fixedDeliveryContent: "KEY", physicalStock: null },
    });
    await order(ctx, productId, skuId, "a@example.com");
    await order(ctx, productId, skuId, "b@example.com");
    expect(stockOf(ctx, skuId)).toBeNull();
    expect((await getPublicCatalog(ctx.database)).products.find((p) => p.id === productId)?.availableStock).toBeNull();

    const set = await onSaveProductSku({
      id: skuId,
      productId,
      name: "Default",
      price: "10.00",
      status: "ACTIVE",
      deliveryType: "FIXED_CARD",
      fixedDeliveryContent: "KEY",
      physicalStock: 5,
      minBuy: 1,
      maxBuy: 1,
      sort: 0,
    });
    expect(set.physicalStock).toBe(5);

    const cleared = await onSaveProductSku({
      id: skuId,
      productId,
      name: "Default",
      price: "10.00",
      status: "ACTIVE",
      deliveryType: "FIXED_CARD",
      fixedDeliveryContent: "KEY",
      physicalStock: null,
      minBuy: 1,
      maxBuy: 1,
      sort: 0,
    });
    expect(cleared.physicalStock).toBeNull();
  });
});
