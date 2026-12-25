// Product cover images uploaded straight from the admin's phone photo
// library. Stored in D1 (zero config, zero cost) and served by the Worker
// at /assets/product-img/<id>.jpg with immutable long cache: every upload
// gets a fresh id, so a replaced cover never hits a stale cached copy.
export const PRODUCT_IMAGE_MAX_BYTES = 500 * 1024;
export const PRODUCT_IMAGE_PATH_PREFIX = "/assets/product-img/";

export function productImageUrl(id: number): string {
  return `${PRODUCT_IMAGE_PATH_PREFIX}${id}.jpg`;
}

export function parseProductImageId(fileName: string): number | null {
  const match = /^([1-9]\d*)\.jpg$/.exec(fileName);
  return match ? Number(match[1]) : null;
}

export function isProductImageUrl(value: string): boolean {
  if (!value.startsWith(PRODUCT_IMAGE_PATH_PREFIX)) return false;
  return parseProductImageId(value.slice(PRODUCT_IMAGE_PATH_PREFIX.length)) !== null;
}

export type ProductImageMime = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

// Sniff magic bytes; never trust the client-provided content type.
export function sniffProductImageMime(bytes: Uint8Array): ProductImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return "image/png";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "image/webp";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  return null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
