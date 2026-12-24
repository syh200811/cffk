import type { ManualQrConfig } from "@/lib/config-schemas";
import { manualQrShortCode } from "@/lib/manual-qr";
import type { PaymentAdapter } from "./types";

// Personal collection QR (semi-automatic): there is no gateway and no
// callback. `create` only hands the checkout page the merchant's QR image,
// the exact item price and the short order
// code for the payment remark. The order is confirmed later by the merchant
// in the admin backend (ADMIN_MANUAL confirm), which triggers delivery.
export function createManualQrAdapter(config: ManualQrConfig): PaymentAdapter {
  return {
    create: async (input) => {
      const channel = input.channel === "wxpay" ? "wxpay" : "alipay";
      const qrImage = channel === "wxpay" ? config.wxpayQrImage : config.alipayQrImage;
      if (!qrImage) throw new Error("MANUAL_QR_IMAGE_NOT_CONFIGURED");
      return {
        mode: "qr",
        qrImage,
        payableAmount: input.amount,
        notice: config.notice || undefined,
        shortCode: manualQrShortCode(input.orderNo),
      };
    },
    // No callback endpoint exists for this provider; never trust one.
    verify: async () => ({ provider: "MANUAL_QR", verified: false, status: "PENDING", message: "MANUAL_QR_NO_CALLBACK" }),
  };
}
