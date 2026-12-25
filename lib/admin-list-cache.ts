// Stale-while-revalidate cache for admin list pages: switching between
// orders/products renders the last result instantly, then the page's own
// loader refreshes it in the background. Module state survives client-side
// navigation because the SPA bundle is not reloaded.
const cache = new Map<string, unknown>();

export function getAdminListCache<T>(key: string): T | null {
  return (cache.get(key) as T | undefined) ?? null;
}

export function setAdminListCache(key: string, value: unknown) {
  cache.set(key, value);
}
