// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { afterEach, describe, expect, test } from "bun:test";
import { provideTelefuncContext } from "telefunc";

import { onGetDiscountCodes, onSaveDiscountCode } from "../../server/discount/admin.telefunc.ts";
import { onCloseAllPendingAdminOrders } from "../../server/order/admin.telefunc.ts";
import { invalidateSiteSettings } from "../../server/site/public-settings.ts";
import { captureRejectionCode } from "../helpers/assertions.ts";
import { seedProduct, seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";

const databases: Array<ReturnType<typeof createTestDatabase>> = [];

afterEach(() => {
  invalidateSiteSettings();
  while (databases.length) databases.pop()!.close();
});

function setup() {
  const context = createTestDatabase();
  databases.push(context);
  seedSiteSettings(context.sqlite);
  invalidateSiteSettings(context.database);
  provideTelefuncContext({ env: { DB: context.database }, user: { id: "root" }, isAdmin: true });
  return context;
}

function insertOrder(
  sqlite: ReturnType<typeof createTestDatabase>["sqlite"],
  orderNo: string,
  buyerClaimedPaidAt: number | null,
) {
  const now = Date.now();
  sqlite
    .query(
      `INSERT INTO \`order\` (orderNo, productNameSnapshot, unitPrice, quantity, amount, paymentProvider, deliveryTypeSnapshot, status, paymentStatus, deliveryStatus, buyerClaimedPaidAt, createdAt, updatedAt)
       VALUES (?, '商品', 2500, 1, 2500, 'MANUAL_QR', 'MANUAL', 'PENDING', 'UNPAID', 'NOT_DELIVERED', ?, ?, ?)`,
    )
    .run(orderNo, buyerClaimedPaidAt, now, now);
}

describe("批量关闭待支付订单", () => {
  test("不关买家已声明付款、待确认到账的订单", async () => {
    const context = setup();
    insertOrder(context.sqlite, "ORDunclaimed1", null);
    insertOrder(context.sqlite, "ORDclaimed001", Date.now());

    const result = await onCloseAllPendingAdminOrders();

    expect(result.closed).toBe(1);
    const rows = context.sqlite
      .query("SELECT orderNo, status FROM `order` ORDER BY orderNo")
      .all() as Array<{ orderNo: string; status: string }>;
    expect(rows).toEqual([
      { orderNo: "ORDclaimed001", status: "PENDING" },
      { orderNo: "ORDunclaimed1", status: "CLOSED" },
    ]);
  });
});

describe("优惠券适用范围", () => {
  test("空选商品且未明确全部商品时拒绝保存，不静默变全部", async () => {
    setup();
    expect(
      await captureRejectionCode(() =>
        onSaveDiscountCode({ code: "EMPTY1", type: "FIXED", value: "1.00", productIds: "", isActive: true }),
      ),
    ).toBe("DISCOUNT_SCOPE_REQUIRED");
    expect(
      await captureRejectionCode(() =>
        onSaveDiscountCode({ code: "EMPTY2", type: "FIXED", value: "1.00", isActive: true }),
      ),
    ).toBe("DISCOUNT_SCOPE_REQUIRED");
  });

  test("明确全部商品才存为全部；选商品存商品并在列表返回商品名", async () => {
    const context = setup();
    seedProduct(context.sqlite, { productId: 7, name: "月卡商品", slug: "monthly-card" });

    const all = await onSaveDiscountCode({
      code: "ALL10",
      type: "PERCENT",
      value: "10",
      allProducts: true,
      productIds: "",
      isActive: true,
    });
    expect(all.productIds).toBeNull();

    const scoped = await onSaveDiscountCode({
      code: "ONE10",
      type: "PERCENT",
      value: "10",
      productIds: "7",
      isActive: true,
    });
    expect(scoped.productIds).toBe("7");

    const list = await onGetDiscountCodes();
    const scopedRow = list.find((row) => row.code === "ONE10");
    expect(scopedRow?.productNames).toEqual(["月卡商品"]);
    expect(scopedRow?.missingProductCount).toBe(0);
  });

  test("适用商品已被删时拒绝保存，列表标出已删除数量", async () => {
    const context = setup();
    const now = Date.now();
    context.sqlite
      .query(
        "INSERT INTO discountCode (code, type, value, productIds, isActive, usedCount, reservedCount, createdAt, updatedAt) VALUES ('GONE10', 'PERCENT', 10, '999', 1, 0, 0, ?, ?)",
      )
      .run(now, now);

    const list = await onGetDiscountCodes();
    expect(list[0]?.productNames).toEqual([]);
    expect(list[0]?.missingProductCount).toBe(1);

    expect(
      await captureRejectionCode(() =>
        onSaveDiscountCode({
          id: list[0]!.id,
          code: "GONE10",
          type: "PERCENT",
          value: "10",
          productIds: "999",
          isActive: true,
        }),
      ),
    ).toBe("DISCOUNT_PRODUCT_NOT_FOUND");
    // And clearing the selection without explicitly choosing 全部商品 also fails.
    expect(
      await captureRejectionCode(() =>
        onSaveDiscountCode({
          id: list[0]!.id,
          code: "GONE10",
          type: "PERCENT",
          value: "10",
          productIds: "",
          isActive: true,
        }),
      ),
    ).toBe("DISCOUNT_SCOPE_REQUIRED");
  });
});
