import { gte } from "drizzle-orm";
import { order } from "@/database/drizzle/schema";

/**
 * Merchant's rule: buyers can only look up orders from the last 30 days.
 * Older orders answer exactly like a wrong order code (not found, nothing
 * leaked) on every buyer-facing lookup — short code, full order number,
 * account order list, email recovery, long poll. The data is NOT deleted:
 * the admin backend keeps seeing every order forever.
 */
export const BUYER_ORDER_VISIBILITY_MS = 30 * 24 * 60 * 60 * 1000;

export function buyerOrderVisibilityCutoff(now = new Date()) {
  return new Date(now.getTime() - BUYER_ORDER_VISIBILITY_MS);
}

export function buyerVisibleOrderCondition(now = new Date()) {
  return gte(order.createdAt, buyerOrderVisibilityCutoff(now));
}
