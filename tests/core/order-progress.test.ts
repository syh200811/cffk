import { describe, expect, test } from "bun:test";

import { isOrderTerminal, orderProgressStep, shouldPollOrder } from "@/lib/order-progress";

const base = { status: "PENDING", paymentStatus: "UNPAID", deliveryStatus: "NOT_DELIVERED", buyerClaimedPaidAt: null, deliveries: [] as string[] };

describe("buyer order progress / polling", () => {
  test("steps advance submitted → confirm → shipping → delivered", () => {
    expect(orderProgressStep(base)).toBe(0);
    expect(orderProgressStep({ ...base, buyerClaimedPaidAt: new Date() })).toBe(1);
    expect(orderProgressStep({ ...base, status: "PAID", paymentStatus: "PAID", buyerClaimedPaidAt: new Date() })).toBe(2);
    expect(orderProgressStep({ ...base, status: "DELIVERED", paymentStatus: "PAID", deliveryStatus: "DELIVERED", deliveries: ["CARD-1"] })).toBe(3);
  });

  test("manual delivery: PAID but not delivered keeps polling", () => {
    const paidAwaitingDelivery = { ...base, status: "PAID", paymentStatus: "PAID", buyerClaimedPaidAt: new Date() };
    expect(shouldPollOrder(paidAwaitingDelivery)).toBe(true);
    expect(isOrderTerminal(paidAwaitingDelivery)).toBe(false);
  });

  test("terminal states stop polling", () => {
    for (const order of [
      { ...base, status: "DELIVERED", paymentStatus: "PAID", deliveryStatus: "DELIVERED", deliveries: ["X"] },
      { ...base, status: "CLOSED" },
      { ...base, status: "FAILED", paymentStatus: "FAILED" },
    ]) {
      expect(shouldPollOrder(order)).toBe(false);
    }
    expect(shouldPollOrder(null)).toBe(false);
    expect(shouldPollOrder(undefined)).toBe(false);
  });
});
