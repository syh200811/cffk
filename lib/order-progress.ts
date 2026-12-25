export type OrderProgressInput = {
  status: string;
  paymentStatus: string;
  deliveryStatus: string;
  buyerClaimedPaidAt?: Date | string | number | null;
  deliveries?: readonly string[];
};

/** Terminal states: polling can stop, nothing will change on its own. */
export function isOrderTerminal(order: OrderProgressInput): boolean {
  return order.status === "DELIVERED" || order.status === "CLOSED" || order.status === "FAILED"
    || order.deliveryStatus === "DELIVERED" || order.deliveryStatus === "FAILED"
    || order.paymentStatus === "FAILED";
}

/** Keep polling through PAID-but-not-delivered (manual delivery) until a terminal state. */
export function shouldPollOrder(order: OrderProgressInput | null | undefined): boolean {
  return Boolean(order) && !isOrderTerminal(order as OrderProgressInput);
}

/**
 * Current step index for 已提交 → 商家确认到账 → 商家发货 → 已发货.
 * 0 = not yet claimed paid, 1 = waiting for merchant to confirm receipt,
 * 2 = receipt confirmed, waiting for merchant to deliver, 3 = delivered.
 */
export function orderProgressStep(order: OrderProgressInput): 0 | 1 | 2 | 3 {
  if (order.status === "DELIVERED" || order.deliveryStatus === "DELIVERED" || (order.deliveries?.length ?? 0) > 0) return 3;
  if (order.paymentStatus === "PAID") return 2;
  if (order.buyerClaimedPaidAt) return 1;
  return 0;
}
