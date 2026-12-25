// Helpers for the MANUAL_QR (personal collection QR, semi-automatic) channel.
// The buyer pays the merchant's personal WeChat/Alipay QR code at the exact
// item price and puts the short order code in the payment remark; the
// merchant reconciles by that code, then confirms receipt in the admin
// backend, which triggers automatic delivery.

/** Short, human-copyable order code shown big on the checkout page. */
export function manualQrShortCode(orderNo: string): string {
  return orderNo.slice(-6).toUpperCase();
}

/** The 6-character code is the tail of the hex order number. */
export function isOrderShortCode(value: string): boolean {
  return /^[0-9A-Fa-f]{6}$/.test(value.trim());
}

export function normalizeOrderShortCode(value: string): string {
  return value.trim().toUpperCase();
}
