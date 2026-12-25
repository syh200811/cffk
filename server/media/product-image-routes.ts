import type { Context, Hono } from "hono";
import { errorCode } from "@/lib/app-error";
import { parseProductImageId, PRODUCT_IMAGE_MAX_BYTES } from "@/lib/product-image";
import { loadProductImage, storeProductImage } from "./product-image";

type Bindings = Record<string, unknown> & { DB: D1Database };
// null = not signed in, false = signed in but not the admin.
type RequireRoot = (context: Context<{ Bindings: Bindings }>) => Promise<{ id: string } | null | false>;

function body(code: string, message: string, data: unknown = null) {
  return { code, message, data };
}

export function registerProductImageRoutes(app: Hono<{ Bindings: Bindings }>, requireRoot: RequireRoot) {
  // Product cover upload straight from the admin's photo library. Bytes go
  // to D1: no S3 config, no keys, no cost. Admin (root) only.
  app.post("/api/product-image/upload", async (context) => {
    const user = await requireRoot(context);
    if (user === false) return context.json(body("ADMIN_ACCESS_REQUIRED", "管理员身份已失效，请重新登录。"), 403);
    if (!user) return context.json(body("AUTH_REQUIRED", "请先登录后再继续操作。"), 401);
    const form = await context.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return context.json(body("MEDIA_UPLOAD_INVALID", "上传文件无效。"), 400);
    if (file.size === 0 || file.size > PRODUCT_IMAGE_MAX_BYTES) {
      return context.json(body("PRODUCT_IMAGE_SIZE_INVALID", "图片太大了，请换一张小一点的。"), 400);
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const data = await storeProductImage(context.env.DB, { bytes, uploadedBy: user.id });
      return context.json(body(0 as unknown as string, "图片上传成功。", data));
    } catch (error) {
      return context.json(body(errorCode(error), "图片上传失败，请换一张照片试试。"), 400);
    }
  });

  // Immutable per-id URL: replacing a cover mints a new id, so browsers and
  // CDNs can cache forever and the storefront refreshes instantly.
  app.get("/assets/product-img/:file", async (context) => {
    const id = parseProductImageId(context.req.param("file"));
    if (id === null) return context.text("Not Found", 404);
    const etag = `"product-img-${id}"`;
    const cacheControl = "public, max-age=31536000, immutable";
    if (context.req.header("if-none-match") === etag) {
      return context.body(null, 304, { etag, "cache-control": cacheControl });
    }
    const image = await loadProductImage(context.env.DB, id);
    if (!image) return context.text("Not Found", 404);
    return context.body(image.bytes.buffer as ArrayBuffer, 200, {
      "content-type": image.mimeType,
      "content-length": String(image.bytes.length),
      "cache-control": cacheControl,
      etag,
      "x-content-type-options": "nosniff",
    });
  });
}
