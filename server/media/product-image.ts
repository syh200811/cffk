import { eq } from "drizzle-orm";
import { createDrizzleDb } from "@/database/drizzle";
import { productImage } from "@/database/drizzle/schema";
import { appError } from "@/lib/app-error";
import {
  base64ToBytes,
  bytesToBase64,
  PRODUCT_IMAGE_MAX_BYTES,
  productImageUrl,
  sniffProductImageMime,
} from "@/lib/product-image";

export async function storeProductImage(
  database: D1Database,
  input: { bytes: Uint8Array; uploadedBy: string },
): Promise<{ id: number; url: string; byteSize: number }> {
  if (input.bytes.length === 0 || input.bytes.length > PRODUCT_IMAGE_MAX_BYTES) {
    appError("PRODUCT_IMAGE_SIZE_INVALID");
  }
  const mimeType = sniffProductImageMime(input.bytes);
  if (!mimeType) appError("PRODUCT_IMAGE_TYPE_INVALID");
  const db = createDrizzleDb(database);
  const [row] = await db
    .insert(productImage)
    .values({
      mimeType: mimeType!,
      dataBase64: bytesToBase64(input.bytes),
      byteSize: input.bytes.length,
      uploadedBy: input.uploadedBy,
      createdAt: new Date(),
    })
    .returning({ id: productImage.id });
  return { id: row.id, url: productImageUrl(row.id), byteSize: input.bytes.length };
}

export async function loadProductImage(
  database: D1Database,
  id: number,
): Promise<{ mimeType: string; bytes: Uint8Array } | null> {
  const db = createDrizzleDb(database);
  const [row] = await db
    .select({ mimeType: productImage.mimeType, dataBase64: productImage.dataBase64 })
    .from(productImage)
    .where(eq(productImage.id, id))
    .limit(1);
  if (!row) return null;
  return { mimeType: row.mimeType, bytes: base64ToBytes(row.dataBase64) };
}
