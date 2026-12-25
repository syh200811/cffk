// pinyin-pro's dictionary is ~286KB; only the admin category/product forms
// need slug suggestions, and only once the merchant starts typing a name.
// Load it on first use instead of shipping it with those pages.
let pending: Promise<typeof import("./slugify")> | null = null;

export function slugifyLazy(value: string): Promise<string> {
  pending ??= import("./slugify");
  return pending.then((mod) => mod.slugify(value));
}
