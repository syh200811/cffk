import assert from "node:assert/strict";
// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import {
  isProductImageUrl,
  parseProductImageId,
  PRODUCT_IMAGE_MAX_BYTES,
  productImageUrl,
  sniffProductImageMime,
} from "../../lib/product-image.ts";
import { loadProductImage, storeProductImage } from "../../server/media/product-image.ts";
import { registerProductImageRoutes } from "../../server/media/product-image-routes.ts";
import { createTestDatabase } from "../helpers/sqlite-d1.ts";

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]);

function fixture() {
  const context = createTestDatabase();
  const now = Date.now();
  context.sqlite
    .query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('admin-1', 'Admin', 'admin@example.com', 1, ?, ?)")
    .run(now, now);
  return context;
}

function appWithAuth(context: ReturnType<typeof createTestDatabase>, auth: { id: string } | null | false) {
  const app = new Hono<{ Bindings: Record<string, unknown> & { DB: D1Database } }>();
  registerProductImageRoutes(app, async () => auth);
  return (request: Request) => app.fetch(request, { DB: context.database });
}

function uploadRequest(bytes: Uint8Array, type = "image/jpeg") {
  const form = new FormData();
  form.append("file", new File([bytes], "cover.jpg", { type }));
  return new Request("https://shop.example.com/api/product-image/upload", { method: "POST", body: form });
}

describe("product image upload", () => {
  test("url helpers round-trip and reject junk", () => {
    expect(productImageUrl(7)).toBe("/assets/product-img/7.jpg");
    expect(parseProductImageId("7.jpg")).toBe(7);
    expect(parseProductImageId("0.jpg")).toBeNull();
    expect(parseProductImageId("../7.jpg")).toBeNull();
    expect(isProductImageUrl("/assets/product-img/7.jpg")).toBe(true);
    expect(isProductImageUrl("/assets/product-img/7.png")).toBe(false);
    expect(isProductImageUrl("https://evil.example.com/assets/product-img/7.jpg")).toBe(false);
  });

  test("sniffs real image types by magic bytes only", () => {
    expect(sniffProductImageMime(JPEG)).toBe("image/jpeg");
    expect(sniffProductImageMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffProductImageMime(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffProductImageMime(new Uint8Array())).toBeNull();
  });

  test("store + load round-trips bytes through D1", async () => {
    const context = fixture();
    const stored = await storeProductImage(context.database, { bytes: JPEG, uploadedBy: "admin-1" });
    expect(stored.url).toBe(`/assets/product-img/${stored.id}.jpg`);
    const loaded = await loadProductImage(context.database, stored.id);
    assert(loaded);
    expect(loaded.mimeType).toBe("image/jpeg");
    expect(Array.from(loaded.bytes)).toEqual(Array.from(JPEG));
    expect(await loadProductImage(context.database, 99999)).toBeNull();
    context.close();
  });

  test("store rejects non-images and oversize payloads", async () => {
    const context = fixture();
    await expect(
      storeProductImage(context.database, { bytes: new TextEncoder().encode("not an image"), uploadedBy: "admin-1" }),
    ).rejects.toThrow();
    const big = new Uint8Array(PRODUCT_IMAGE_MAX_BYTES + 1);
    big.set(JPEG.subarray(0, 3));
    await expect(storeProductImage(context.database, { bytes: big, uploadedBy: "admin-1" })).rejects.toThrow();
    context.close();
  });

  test("upload route requires the admin", async () => {
    const context = fixture();
    const anon = appWithAuth(context, null);
    expect((await anon(uploadRequest(JPEG))).status).toBe(401);
    const buyer = appWithAuth(context, false);
    expect((await buyer(uploadRequest(JPEG))).status).toBe(403);
    context.close();
  });

  test("admin uploads, then image serves with immutable cache + etag", async () => {
    const context = fixture();
    const fetchApp = appWithAuth(context, { id: "admin-1" });
    const uploaded = await fetchApp(uploadRequest(JPEG));
    expect(uploaded.status).toBe(200);
    const payload = (await uploaded.json()) as { data: { id: number; url: string } };
    expect(payload.data.url).toBe(`/assets/product-img/${payload.data.id}.jpg`);

    const image = await fetchApp(new Request(`https://shop.example.com${payload.data.url}`));
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/jpeg");
    expect(image.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const etag = image.headers.get("etag");
    expect(etag).toBe(`"product-img-${payload.data.id}"`);
    expect(Array.from(new Uint8Array(await image.arrayBuffer()))).toEqual(Array.from(JPEG));

    const revalidated = await fetchApp(
      new Request(`https://shop.example.com${payload.data.url}`, { headers: { "if-none-match": etag! } }),
    );
    expect(revalidated.status).toBe(304);

    expect((await fetchApp(new Request("https://shop.example.com/assets/product-img/99999.jpg"))).status).toBe(404);
    expect((await fetchApp(new Request("https://shop.example.com/assets/product-img/abc.jpg"))).status).toBe(404);
    context.close();
  });

  test("upload route rejects disguised non-image files", async () => {
    const context = fixture();
    const fetchApp = appWithAuth(context, { id: "admin-1" });
    const response = await fetchApp(uploadRequest(new TextEncoder().encode("<html>hi</html>")));
    expect(response.status).toBe(400);
    context.close();
  });
});
