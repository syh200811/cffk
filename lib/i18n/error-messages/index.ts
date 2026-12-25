import type { StorefrontLocale } from "@/lib/storefront-preferences";
import { zhCNErrorMessages } from "./zh-CN";

// Only zh-CN ships initially; other locales register on language switch
// (see loadLocaleMessages in storefront-preferences).
export const errorMessagesByLocale: Partial<Record<StorefrontLocale, Record<string, string>>> &
  Record<"zh-CN", Record<string, string>> = { "zh-CN": zhCNErrorMessages };
