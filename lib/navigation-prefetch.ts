// Warm the browser HTTP cache with the pageContext JSON Vike fetches on
// client-side navigation, so tapping a link does not wait on the server.
// The server marks those responses `private, max-age=8` (see hono.ts),
// which bounds staleness; checkout/payment pages are never prefetched.
const SKIP_PREFIXES = ["/checkout", "/payment-result", "/api/", "/assets/"];
const warmedAt = new Map<string, number>();
const WARM_TTL_MS = 8_000;

export function pageContextUrl(pathname: string): string {
  const clean = pathname === "/" ? "/index" : pathname.replace(/\/$/, "");
  return `${clean}/index.pageContext.json`.replace("/index/index.", "/index.");
}

function shouldWarm(url: URL): boolean {
  if (url.origin !== window.location.origin) return false;
  if (url.pathname === window.location.pathname) return false;
  if (SKIP_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return false;
  if (/\.(png|jpe?g|webp|svg|ico|css|js|json|txt|xml|pdf|zip)$/i.test(url.pathname)) return false;
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return false;
  return true;
}

export function warmPageContext(href: string) {
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return;
  }
  if (!shouldWarm(url)) return;
  const key = url.pathname;
  const last = warmedAt.get(key) ?? 0;
  if (Date.now() - last < WARM_TTL_MS) return;
  warmedAt.set(key, Date.now());
  void fetch(pageContextUrl(url.pathname), { credentials: "same-origin" }).catch(() => {
    warmedAt.delete(key);
  });
}

export function warmVisibleNavLinks() {
  const anchors = [...document.querySelectorAll<HTMLAnchorElement>("nav a[href], header a[href], footer a[href]")];
  const seen = new Set<string>();
  let count = 0;
  for (const anchor of anchors) {
    const href = anchor.getAttribute("href");
    if (!href || seen.has(href)) continue;
    seen.add(href);
    if (count++ >= 10) break;
    window.setTimeout(() => warmPageContext(href), count * 120);
  }
}
