// Helpers for the MANUAL_QR (personal collection QR, semi-automatic) channel.
// The buyer pays the merchant's personal WeChat/Alipay QR code at the exact
// item price and puts the short order code in the payment remark; the
// merchant reconciles by that code, then confirms receipt in the admin
// backend, which triggers automatic delivery.

/** Short, human-copyable order code shown big on the checkout page. */
export function manualQrShortCode(orderNo: string): string {
  return orderNo.slice(-6).toUpperCase();
}
