// Brand images are served by Worker routes (server/hono.ts) decoded from
// the base64 constants in lib/logo-cat.ts / lib/bg-snow-cat.ts, with
// immutable long-term cache headers. Pages must reference these URLs
// instead of inlining the data URIs, which added ~145KB to every HTML
// response and could not be cached. Bump the version suffix when the
// artwork changes.
export const LOGO_CAT_URL = "/assets/logo-cat.v1.jpg";
export const BG_SNOW_CAT_URL = "/assets/bg-snow-cat.v1.jpg";
export const SUPPORT_QR_URL = "/assets/support-qr.v1.jpg";
