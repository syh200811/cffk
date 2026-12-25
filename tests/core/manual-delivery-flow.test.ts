// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { afterEach, describe, expect, test } from "bun:test";
import { provideTelefuncContext } from "telefunc";

import { onSaveProduct } from "../../server/catalog/admin.telefunc.ts";
import { getDashboardData } from "../../server/dashboard/metrics.ts";
import { onGetAdminOrders, onRecordManualDelivery, onReplenishAdminOrder } from "../../server/order/admin.telefunc.ts";
import { claimOrderPaid, getOrderForQuery } from "../../server/order/service.ts";
import { PaymentFlowService } from "../../server/payment/flow-service.ts";
import { invalidateSiteSettings } from "../../server/site/public-settings.ts";
import { seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";

const databases: Array<ReturnType<typeof createTestDatabase>> = [];
afterEach(() => {
  while (databases.length) databases.pop()!.close();
});

// 进货转卖全流程：空分类上架手动发货商品 → 买家扫码下单 → 点已付款 →
// 商家确认到账 → 待发货（不自动发）→ 进货后填内容发货 → 买家查单看到。
describe("手动发货全流程", () => {
  test("上架只填名/价/图/库存，确认到账进待发货，填内容后买家可见", async () => {
    const ctx = createTestDatabase();
    databases.push(ctx);
    seedSiteSettings(ctx.sqlite, { siteName: "小窝", currency: "CNY", exchangeRate: 1 });
    invalidateSiteSettings(ctx.database);
    const now = Date.now();
    ctx.sqlite
      .query("INSERT INTO paymentProvider (provider, instanceKey, name, displayName, isEnabled, sort, configJson, createdAt, updatedAt) VALUES ('MANUAL_QR', 'manual_qr_main', '个人收款码', '支付宝/微信扫码', 1, 10, ?, ?, ?)")
      .run(JSON.stringify({ schemaVersion: 1, channels: ["alipay"], alipayQrImage: "data:image/png;base64,iVBORw0KGgo=", notice: "备注填订单码", returnUrl: "/payment-result" }), now, now);
    const provider = ctx.sqlite.query("SELECT id FROM paymentProvider WHERE instanceKey = 'manual_qr_main'").get() as { id: number };
    provideTelefuncContext({ env: { DB: ctx.database }, user: { id: "root" }, isAdmin: true });

    // 空分类、无发货内容、库存留空，手动发货上架。
    const saved = await onSaveProduct({
      categoryId: null,
      name: "转卖商品",
      slug: "",
      description: "",
      coverImage: "/assets/product-img/1.jpg",
      status: "ACTIVE",
      sort: 0,
      deliveryType: "MANUAL",
      skus: [{ name: "默认规格", price: "25.00", status: "ACTIVE", deliveryType: "MANUAL", fixedDeliveryContent: "", physicalStock: null, minBuy: 1, maxBuy: 1, sort: 0 }],
    });
    const sku = ctx.sqlite.query("SELECT id, physicalStock FROM productSku WHERE productId = ?").get(saved.id) as { id: number; physicalStock: number | null };
    expect(sku.physicalStock).toBeNull();

    // 买家下单（扫码付原价）→ 点「我已付款」。
    const created = await new PaymentFlowService(ctx.database).create({
      productId: saved.id,
      productSkuId: sku.id,
      quantity: 1,
      paymentProviderId: provider.id,
      paymentChannel: "alipay",
      contactType: "EMAIL",
      contactValue: "buyer@example.com",
    }, null, "zh-CN");
    await claimOrderPaid(ctx.database, created.orderNo, null, "buyer@example.com");

    const todoBefore = await onGetAdminOrders({ todo: true });
    expect(todoBefore.orders).toHaveLength(1);
    expect(todoBefore.orders[0]?.awaitingConfirmation).toBe(true);
    expect((await getDashboardData(ctx.database)).metrics.pendingConfirmOrders).toBe(1);

    // 商家确认到账 → 不自动发货，进待发货。
    const orderRow = ctx.sqlite.query("SELECT id FROM `order` WHERE orderNo = ?").get(created.orderNo) as { id: number };
    await onReplenishAdminOrder({ orderId: orderRow.id });
    const afterConfirm = ctx.sqlite.query("SELECT status, paymentStatus, deliveryStatus FROM `order` WHERE id = ?").get(orderRow.id) as { status: string; paymentStatus: string; deliveryStatus: string };
    expect(afterConfirm.paymentStatus).toBe("PAID");
    expect(afterConfirm.deliveryStatus).toBe("NOT_DELIVERED");

    const awaiting = await onGetAdminOrders({ awaitingDelivery: true });
    expect(awaiting.orders.map((o) => o.id)).toEqual([orderRow.id]);
    expect(awaiting.orders[0]?.awaitingDelivery).toBe(true);
    const metrics = (await getDashboardData(ctx.database)).metrics;
    expect(metrics.pendingConfirmOrders).toBe(0);
    expect(metrics.pendingDeliveryOrders).toBe(1);

    // 进货后填发货内容 → 买家查单看到。
    await onRecordManualDelivery({ orderId: orderRow.id, content: "账号：demo 密码：secret123" });
    const queried = await getOrderForQuery(ctx.database, created.orderNo, null, "buyer@example.com");
    expect(queried?.deliveryStatus).toBe("DELIVERED");
    expect(JSON.stringify(queried)).toContain("secret123");
    expect((await onGetAdminOrders({ todo: true })).orders).toHaveLength(0);
  });
});
