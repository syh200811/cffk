export type OrderStatus = "PENDING" | "PAID" | "DELIVERED" | "CLOSED" | "FAILED";
export type PaymentStatus = "UNPAID" | "PAID" | "FAILED";

export type PaymentConfirmationOutcome = "CONFIRMED" | "ALREADY_PAID" | "NOT_PAYABLE";

export function paymentConfirmationOutcome(status: OrderStatus, paymentStatus: PaymentStatus): PaymentConfirmationOutcome {
  if (paymentStatus === "PAID") return "ALREADY_PAID";
  return status === "PENDING" && paymentStatus === "UNPAID" ? "CONFIRMED" : "NOT_PAYABLE";
}

export function canConfirmPayment(status: OrderStatus, paymentStatus: PaymentStatus) {
  return paymentConfirmationOutcome(status, paymentStatus) === "CONFIRMED";
}

/** Unpaid orders auto-close (and release reserved stock) after 5 minutes. */
export const ORDER_PAYMENT_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * A buyer may self-cancel only while the order is unpaid and they have not
 * declared payment ("我已付款" orders may already have real money in flight,
 * so those go through support and are kept for 24h instead).
 */
export function canBuyerCancelOrder(order: { status: OrderStatus; paymentStatus: PaymentStatus; buyerClaimedPaidAt?: Date | string | number | null }) {
  return order.status === "PENDING" && order.paymentStatus === "UNPAID" && !order.buyerClaimedPaidAt;
}

/** Milliseconds until an unpaid order auto-closes; <= 0 means due/overdue. */
export function orderAutoCloseRemainingMs(createdAt: Date | string | number, nowMs: number) {
  return new Date(createdAt).getTime() + ORDER_PAYMENT_TIMEOUT_MS - nowMs;
}
