// Warm the browser HTTP cache with the pageContext JSON Vike fetches on
// client-side navigation, so tapping ANY same-origin link (storefront
// product cards, categories, footer, order lookup, login) does not wait on
// the server. Admin pages are prefetched only while browsing the admin area
// itself (the merchant's own session on their own device; responses are
// `private` cached), never from the storefront. The server
// marks those responses `private, max-age=8` (see hono.ts), which bounds
// staleness. Vike's own staticAssets viewport prefetch warms the JS chunks;
// this module warms the data.
//
// Throttling: viewport links are queued and fetched only while the browser
// is idle, with a small concurrency cap. Save-Data / 2G disables idle
// prefetch entirely (pointerdown still warms the one link being tapped),
// 3G drops to a single concurrent fetch.
const SKIP_PREFIXES = [
  "/checkout",
  "/payment-result",
  "/api/",
  "/assets/",
  "/auth/",
  "/logout",
  "/sign-out",
  "/setup",
];
const SKIP_SEGMENTS = ["/logout", "/sign-out", "/download", "/export"];
// The admin area lives under a secret first segment (/{ADMIN_PATH}/...), which
// the client cannot know directly. Every storefront route has a known first
// segment, so an unknown first segment is the admin root or an admin page;
// known admin subpaths under it confirm that. Never prefetch admin pages:
// warming them wastes the merchant's bandwidth and caches private page data.
const PUBLIC_FIRST_SEGMENTS = new Set([
  "", "product", "order", "account", "checkout", "payment-result",
  "login", "signup", "register", "forgot-password", "reset-password",
  "verify-email", "two-factor", "auth", "setup", "_error",
]);
const ADMIN_SUB_SEGMENTS = new Set([
  "dash", "catalog", "orders", "push", "suppliers", "system", "users", "account",
]);

/**
 * May `targetPathname` be warmed from `currentPathname`? Admin targets only
 * from inside the admin area, so storefront visitors never trigger admin
 * requests, while the merchant's own navigation stays instant.
 */
export function canWarmPathname(targetPathname: string, currentPathname: string): boolean {
  if (!isAdminPathname(targetPathname)) return true;
  return isAdminPathname(currentPathname);
}

/** True for /{adminPath} and /{adminPath}/<admin page> style paths. */
export function isAdminPathname(pathname: string): boolean {
  const segments = pathname.split("/").filter(Boolean);
  if (!segments.length || PUBLIC_FIRST_SEGMENTS.has(segments[0])) return false;
  return segments.length === 1 || ADMIN_SUB_SEGMENTS.has(segments[1]);
}
const SENSITIVE_PARAMS = ["token", "code", "secret", "password", "otp", "signature", "sign"];
const WARM_TTL_MS = 8_000;

const warmedAt = new Map<string, number>();
const inFlight = new Set<string>();
const queue: string[] = [];
const queued = new Set<string>();
let idleScheduled = false;

type ConnectionInfo = { saveData?: boolean; effectiveType?: string };

function connection(): ConnectionInfo {
  return (navigator as Navigator & { connection?: ConnectionInfo }).connection ?? {};
}

/** Idle (viewport) prefetch allowed at all? Pointer prefetch always is. */
function idlePrefetchAllowed(): boolean {
  const conn = connection();
  if (conn.saveData) return false;
  if (conn.effectiveType === "slow-2g" || conn.effectiveType === "2g") return false;
  return true;
}

function concurrencyCap(): number {
  if (connection().effectiveType === "3g") return 1;
  // Admin nav has many links; warm them in parallel so the whole menu is
  // ready before the merchant taps, not one-by-one.
  return isAdminPathname(window.location.pathname) ? 4 : 2;
}

export function pageContextUrl(pathname: string): string {
  const clean = pathname === "/" ? "/index" : pathname.replace(/\/$/, "");
  return `${clean}/index.pageContext.json`.replace("/index/index.", "/index.");
}

function shouldWarm(url: URL, anchor?: HTMLAnchorElement | null): boolean {
  if (url.origin !== window.location.origin) return false;
  if (url.pathname === window.location.pathname && !url.search) return false;
  if (anchor) {
    if (anchor.target && anchor.target !== "_self") return false;
    if (anchor.hasAttribute("download")) return false;
    const rel = anchor.rel?.toLowerCase() ?? "";
    if (rel.includes("external") || rel.includes("nofollow")) return false;
  }
  if (!canWarmPathname(url.pathname, window.location.pathname)) return false;
  if (SKIP_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return false;
  if (SKIP_SEGMENTS.some((segment) => url.pathname.includes(segment))) return false;
  if (/\.(png|jpe?g|webp|svg|ico|css|js|json|txt|xml|pdf|zip|csv|xlsx?)$/i.test(url.pathname)) return false;
  for (const param of SENSITIVE_PARAMS) {
    if (url.searchParams.has(param)) return false;
  }
  return true;
}

function parseHref(href: string): URL | null {
  try {
    return new URL(href, window.location.href);
  } catch {
    return null;
  }
}

function fetchWarm(key: string) {
  inFlight.add(key);
  void fetch(pageContextUrl(key), { credentials: "same-origin" })
    .catch(() => {
      warmedAt.delete(key);
    })
    .finally(() => {
      inFlight.delete(key);
      pumpQueue();
    });
}

function pumpQueue() {
  while (queue.length > 0 && inFlight.size < concurrencyCap()) {
    const key = queue.shift()!;
    queued.delete(key);
    if (Date.now() - (warmedAt.get(key) ?? 0) < WARM_TTL_MS) continue;
    warmedAt.set(key, Date.now());
    fetchWarm(key);
  }
}

function scheduleIdlePump() {
  if (idleScheduled) return;
  idleScheduled = true;
  const run = () => {
    idleScheduled = false;
    if (!document.hidden) pumpQueue();
  };
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback;
  if (idle) idle(run, { timeout: 2_000 });
  else window.setTimeout(run, 300);
}

/** Queue a link for idle prefetch (viewport entry). */
export function queueWarmPageContext(href: string, anchor?: HTMLAnchorElement | null) {
  if (!idlePrefetchAllowed()) return;
  const url = parseHref(href);
  if (!url || !shouldWarm(url, anchor)) return;
  const key = url.pathname;
  if (inFlight.has(key) || queued.has(key)) return;
  if (Date.now() - (warmedAt.get(key) ?? 0) < WARM_TTL_MS) return;
  queue.push(key);
  queued.add(key);
  scheduleIdlePump();
}

/** Warm immediately: pointerdown / hover / focus on the link being used. */
export function warmPageContext(href: string, anchor?: HTMLAnchorElement | null) {
  const url = parseHref(href);
  if (!url || !shouldWarm(url, anchor)) return;
  const key = url.pathname;
  if (inFlight.has(key)) return;
  if (Date.now() - (warmedAt.get(key) ?? 0) < WARM_TTL_MS) return;
  warmedAt.set(key, Date.now());
  fetchWarm(key);
}

let observer: IntersectionObserver | null = null;
let mutationObserver: MutationObserver | null = null;
const observed = new WeakSet<HTMLAnchorElement>();

function observeAnchor(anchor: HTMLAnchorElement) {
  if (!observer || observed.has(anchor)) return;
  observed.add(anchor);
  observer.observe(anchor);
}

function scanAnchors(root: ParentNode) {
  root.querySelectorAll<HTMLAnchorElement>("a[href]").forEach(observeAnchor);
}

/**
 * Start watching every same-origin link on the page: links entering the
 * viewport are queued for idle prefetch, and links added later (lists
 * render after their data loads) are picked up via MutationObserver.
 * Returns a stop function.
 */
export function startLinkPrefetch(): () => void {
  if (typeof window === "undefined" || observer) return () => {};
  if ("IntersectionObserver" in window) {
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const anchor = entry.target as HTMLAnchorElement;
          observer?.unobserve(anchor);
          const href = anchor.getAttribute("href");
          if (href) queueWarmPageContext(href, anchor);
        }
      },
      { rootMargin: "200px" },
    );
    scanAnchors(document);
    mutationObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof HTMLAnchorElement) observeAnchor(node);
          else if (node instanceof HTMLElement) scanAnchors(node);
        });
      }
    });
    mutationObserver.observe(document.body, { childList: true, subtree: true });
  }
  return stopLinkPrefetch;
}

export function stopLinkPrefetch() {
  observer?.disconnect();
  mutationObserver?.disconnect();
  observer = null;
  mutationObserver = null;
  queue.length = 0;
  queued.clear();
}

/** Re-scan after client-side navigation (new page, new links). */
export function refreshLinkPrefetch() {
  if (!observer) return;
  scanAnchors(document);
}

/** Back-compat: queue every link on the page for idle prefetch. */
export function warmVisibleNavLinks() {
  document.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((anchor) => {
    const href = anchor.getAttribute("href");
    if (href) queueWarmPageContext(href, anchor);
  });
}
