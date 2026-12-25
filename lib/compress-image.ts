// Browser-only: shrink a photo picked from the phone library before upload
// so a multi-MB iPhone shot becomes a fast ~100KB cover. Safari decodes
// HEIC natively via <img>; browsers that cannot decode the file surface a
// friendly error instead of uploading something broken.
import { PRODUCT_IMAGE_MAX_BYTES } from "@/lib/product-image";

const MAX_EDGE = 1000;
const INITIAL_QUALITY = 0.82;

async function decodeImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, cleanup: () => bitmap.close() };
    } catch {
      // Fall through to <img> decoding (HEIC on Safari).
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, cleanup: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("IMAGE_DECODE_FAILED");
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("IMAGE_ENCODE_FAILED"))), "image/jpeg", quality);
  });
}

export async function compressImageForUpload(file: File): Promise<Blob> {
  const { source, width, height, cleanup } = await decodeImage(file);
  try {
    if (!width || !height) throw new Error("IMAGE_DECODE_FAILED");
    let edge = MAX_EDGE;
    let quality = INITIAL_QUALITY;
    for (let attempt = 0; attempt < 6; attempt++) {
      const scale = Math.min(1, edge / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("IMAGE_ENCODE_FAILED");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      const blob = await canvasToBlob(canvas, quality);
      if (blob.size <= PRODUCT_IMAGE_MAX_BYTES) return blob;
      // Still too big: drop quality first, then shrink dimensions.
      if (quality > 0.55) quality -= 0.12;
      else edge = Math.round(edge * 0.75);
    }
    throw new Error("IMAGE_TOO_LARGE");
  } finally {
    cleanup();
  }
}

// XHR instead of fetch so the admin sees real upload progress on mobile data.
export function uploadProductImage(blob: Blob, onProgress: (percent: number) => void): Promise<{ id: number; url: string }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("file", blob, "cover.jpg");
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/product-image/upload");
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      const payload = xhr.response as { code?: unknown; message?: string; data?: { id: number; url: string } } | null;
      if (xhr.status >= 200 && xhr.status < 300 && payload?.data?.url) resolve(payload.data);
      else reject(new Error(payload?.message || "图片上传失败，请重试。"));
    };
    xhr.onerror = () => reject(new Error("网络不好，图片没传上去，请重试。"));
    xhr.timeout = 60_000;
    xhr.ontimeout = () => reject(new Error("IMAGE_UPLOAD_TIMEOUT"));
    xhr.send(form);
  });
}
