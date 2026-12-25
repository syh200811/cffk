import type { RuntimeAdapter } from "@universal-middleware/core";
import { isUsernamePlaceholderEmail } from "@/lib/username-account";
import { getSiteSettings } from "@/server/site/public-settings";

function normalizeOrigin(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

// The configured public site URL is authoritative when a third-party CDN
// changes the request Host while proxying to a Cloudflare Worker custom domain.
// Never fall back to the request origin: auth emails must only link to the
// administrator-configured domain, so a forged Host header cannot poison
// password reset or verification links. Callers treat null as "not configured".
export async function resolveAuthOrigin(runtime: RuntimeAdapter): Promise<string | null> {
  if (runtime.runtime !== "workerd" || !runtime.env?.DB) return null;

  try {
    const setting = await getSiteSettings(runtime.env.DB as D1Database);
    return setting.siteUrl ? normalizeOrigin(setting.siteUrl) : null;
  } catch {
    return null;
  }
}

export function rewriteRequestOrigin(request: Request, origin: string): Request {
  const url = new URL(request.url);
  const rewrittenUrl = new URL(`${url.pathname}${url.search}`, origin);
  const headers = new Headers(request.headers);
  headers.set("host", rewrittenUrl.host);

  return new Request(rewrittenUrl, {
    method: request.method,
    headers,
    body: request.body,
    // Cloudflare Workers requires duplex when forwarding a request body.
    // @ts-expect-error Cloudflare Workers RequestInit extension
    duplex: "half",
  });
}

// Username + password sign-up carries an internal placeholder email and never
// sends mail (see server/better-auth.ts guards), so it must not be blocked by
// the missing-site-URL gate that protects outgoing email links. Reads a clone
// so the original request body stays intact for Better Auth.
export async function isUsernamePlaceholderSignUp(request: Request): Promise<boolean> {
  try {
    const body = (await request.clone().json()) as { email?: unknown };
    return typeof body.email === "string" && isUsernamePlaceholderEmail(body.email);
  } catch {
    return false;
  }
}

export function withAuthNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store, max-age=0");
  headers.append("Vary", "Cookie");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
