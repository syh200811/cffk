import { describe, expect, test } from "bun:test";
import { canWarmPathname, isAdminPathname, pageContextUrl } from "@/lib/navigation-prefetch";

describe("navigation prefetch admin gating", () => {
  test("admin pages warm only from inside the admin area", () => {
    expect(canWarmPathname("/k7/orders", "/k7/dash")).toBe(true);
    expect(canWarmPathname("/k7/catalog/products", "/k7/orders")).toBe(true);
    expect(canWarmPathname("/k7/orders", "/")).toBe(false);
    expect(canWarmPathname("/k7/orders", "/product/tg")).toBe(false);
  });

  test("storefront pages warm from anywhere", () => {
    expect(canWarmPathname("/product/tg", "/")).toBe(true);
    expect(canWarmPathname("/", "/k7/dash")).toBe(true);
  });

  test("admin pathname detection", () => {
    expect(isAdminPathname("/k7")).toBe(true);
    expect(isAdminPathname("/k7/orders")).toBe(true);
    expect(isAdminPathname("/product/tg")).toBe(false);
    expect(isAdminPathname("/")).toBe(false);
  });

  test("pageContext url shape", () => {
    expect(pageContextUrl("/k7/orders")).toBe("/k7/orders/index.pageContext.json");
    expect(pageContextUrl("/")).toBe("/index.pageContext.json");
  });
});
