// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { afterEach, describe, expect, test } from "bun:test";
import { provideTelefuncContext } from "telefunc";

import { onSaveProduct } from "../../server/catalog/admin.telefunc.ts";
import { getPublicCatalog } from "../../server/catalog/public.ts";
import { invalidateSiteSettings } from "../../server/site/public-settings.ts";
import { seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";
import { productFormSchema, defaultProductForm } from "../../pages/@adminPath/catalog/products/product-form.ts";

const databases: Array<ReturnType<typeof createTestDatabase>> = [];
afterEach(() => {
  while (databases.length) databases.pop()!.close();
});

function createContext() {
  const ctx = createTestDatabase();
  databases.push(ctx);
  seedSiteSettings(ctx.sqlite, { siteName: "小窝", currency: "CNY", exchangeRate: 1 });
  invalidateSiteSettings(ctx.database);
  // 故意不建任何分类：复现用户删光分类后上架第一个商品。
  provideTelefuncContext({ env: { DB: ctx.database }, user: { id: "root" }, isAdmin: true });
  return ctx;
}

function minimalInput(overrides: Record<string, unknown> = {}) {
  return {
    categoryId: null,
    name: "第一个商品",
    slug: "",
    description: "",
    coverImage: "/assets/product-img/1.jpg",
    status: "ACTIVE" as const,
    sort: 0,
    deliveryType: "FIXED_CARD" as const,
    skus: [{
      name: "默认规格",
      price: "9.90",
      status: "ACTIVE" as const,
      deliveryType: "FIXED_CARD" as const,
      fixedDeliveryContent: "发货内容TEST",
      physicalStock: null,
      minBuy: 1,
      maxBuy: 1,
      sort: 0,
    }],
    ...overrides,
  };
}

describe("空分类上架商品（管理员零限制）", () => {
  test("客户端表单：没分类、没 slug、没详情也能过校验", () => {
    const form = { ...defaultProductForm(), name: "第一个商品" };
    const result = productFormSchema.safeParse(form);
    expect(result.success).toBe(true);
  });

  test("服务端：空分类自动建默认分类，商品上架且前台可见", async () => {
    const ctx = createContext();
    const saved = await onSaveProduct(minimalInput());
    expect(saved.status).toBe("ACTIVE");
    expect(saved.categoryId).not.toBeNull();
    expect(saved.slug.length).toBeGreaterThan(0);
    const categories = ctx.sqlite.query("SELECT name, slug, status FROM category").all() as Array<{ name: string; slug: string; status: string }>;
    expect(categories).toEqual([{ name: "默认分类", slug: "default", status: "ACTIVE" }]);
    const catalog = await getPublicCatalog(ctx.database);
    expect(catalog.products.map((p) => p.id)).toContain(saved.id);
  });

  test("同名商品 slug 冲突自动加后缀，不报错", async () => {
    createContext();
    const first = await onSaveProduct(minimalInput());
    const second = await onSaveProduct(minimalInput());
    expect(second.slug).not.toBe(first.slug);
  });

  test("编辑已有商品：分类被删后保存不被拦", async () => {
    const ctx = createContext();
    const saved = await onSaveProduct(minimalInput());
    ctx.sqlite.query("UPDATE product_v2 SET categoryId = NULL").run();
    ctx.sqlite.query("DELETE FROM category").run();
    const sku = ctx.sqlite.query("SELECT id FROM productSku WHERE productId = ?").get(saved.id) as { id: number };
    const input = minimalInput({ id: saved.id, name: "改个名" });
    (input.skus[0] as Record<string, unknown>).id = sku.id;
    const edited = await onSaveProduct(input);
    expect(edited.name).toBe("改个名");
    expect(edited.categoryId).not.toBeNull();
  });
});
