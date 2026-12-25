// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { afterEach, describe, expect, test } from "bun:test";

import { guestOrderQueryEmail, GUEST_ORDER_GROUP_KEY } from "../../lib/local-orders.ts";
import { displayContactValue } from "../../lib/username-account.ts";
import { claimOrderPaid, getOrderForQuery, normalizeOrderContact } from "../../server/order/service.ts";
import { seedSiteSettings } from "../helpers/fixtures.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";

const databases: Array<ReturnType<typeof createTestDatabase>> = [];
afterEach(() => { while (databases.length) databases.pop()!.close(); });

describe("结账联系方式选填", () => {
  test("不填也能下单（登录用户/游客留空）", () => {
    expect(normalizeOrderContact("OTHER", undefined)).toEqual({
      contactType: "OTHER", contactValue: null, contactEmailNormalized: null,
    });
    expect(normalizeOrderContact("OTHER", "  ")).toEqual({
      contactType: "OTHER", contactValue: null, contactEmailNormalized: null,
    });
  });

  test("内部占位邮箱绝不存到订单上", () => {
    expect(normalizeOrderContact("EMAIL", "syh200811@account.local")).toEqual({
      contactType: "OTHER", contactValue: null, contactEmailNormalized: null,
    });
  });

  test("昵称/手机号原样保存，不校验邮箱格式", () => {
    expect(normalizeOrderContact("OTHER", "辣椒聊小明")).toEqual({
      contactType: "OTHER", contactValue: "辣椒聊小明", contactEmailNormalized: null,
    });
    expect(normalizeOrderContact("OTHER", "13800000000").contactValue).toBe("13800000000");
  });

  test("真邮箱仍按 EMAIL 存，游客邮箱查单/恢复不受影响", () => {
    expect(normalizeOrderContact("OTHER", " Buyer@Example.com ")).toEqual({
      contactType: "EMAIL", contactValue: "Buyer@Example.com", contactEmailNormalized: "buyer@example.com",
    });
  });

  test("占位邮箱显示为 @账号名", () => {
    expect(displayContactValue("syh200811@account.local")).toBe("@syh200811");
    expect(displayContactValue("buyer@example.com")).toBe("buyer@example.com");
    expect(displayContactValue(null)).toBeNull();
    expect(displayContactValue("")).toBeNull();
  });

  test("本机订单分组只有真邮箱才作为查单邮箱发送", () => {
    expect(guestOrderQueryEmail("buyer@example.com")).toBe("buyer@example.com");
    expect(guestOrderQueryEmail(GUEST_ORDER_GROUP_KEY)).toBeUndefined();
    expect(guestOrderQueryEmail("辣椒聊小明")).toBeUndefined();
    expect(guestOrderQueryEmail("syh200811@account.local")).toBeUndefined();
  });
});

function seedOrders(ctx: ReturnType<typeof createTestDatabase>) {
  seedSiteSettings(ctx.sqlite, { siteName: "小窝", currency: "CNY", exchangeRate: 1 });
  const now = Date.now();
  const insert = (orderNo: string, contactType: string, contactValue: string | null, normalized: string | null) =>
    ctx.sqlite.query(
      `INSERT INTO "order" (orderNo, status, paymentStatus, deliveryStatus, contactType, contactValue, contactEmailNormalized,
        productNameSnapshot, unitPrice, quantity, amount, deliveryTypeSnapshot, currency, baseAmount, exchangeRate, paymentProvider, createdAt, updatedAt)
       VALUES (?, 'PENDING', 'UNPAID', 'NOT_DELIVERED', ?, ?, ?, '转卖商品', 2500, 1, 2500, 'MANUAL', 'CNY', 2500, 1, 'MANUAL_QR', ?, ?)`,
    ).run(orderNo, contactType, contactValue, normalized, now, now);
  insert("ORDnocontact1", "OTHER", null, null);
  insert("ORDnickname1", "OTHER", "辣椒聊小明", null);
  insert("ORDwithemail1", "EMAIL", "buyer@example.com", "buyer@example.com");
}

describe("游客无邮箱查单", () => {
  test("没填联系方式/填昵称的订单，凭完整订单号可查可认领付款", async () => {
    const ctx = createTestDatabase(); databases.push(ctx); seedOrders(ctx);
    expect((await getOrderForQuery(ctx.database, "ORDnocontact1", null))?.orderNo).toBe("ORDnocontact1");
    expect((await getOrderForQuery(ctx.database, "ORDnickname1", null))?.orderNo).toBe("ORDnickname1");
    const claimed = await claimOrderPaid(ctx.database, "ORDnocontact1", null);
    expect(claimed.buyerClaimedPaidAt).toBeInstanceOf(Date);
  });

  test("填了邮箱的订单仍要邮箱匹配，不降保护", async () => {
    const ctx = createTestDatabase(); databases.push(ctx); seedOrders(ctx);
    expect(await getOrderForQuery(ctx.database, "ORDwithemail1", null)).toBeNull();
    expect(await getOrderForQuery(ctx.database, "ORDwithemail1", null, "wrong@example.com")).toBeNull();
    expect((await getOrderForQuery(ctx.database, "ORDwithemail1", null, "buyer@example.com"))?.orderNo).toBe("ORDwithemail1");
  });
});
