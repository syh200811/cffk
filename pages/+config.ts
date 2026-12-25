import type { Config } from "vike/types";
import vikeVue from "vike-vue/config";

// Default config (can be overridden by pages)
// https://vike.dev/config

const config: Config = {
  title: "活着的小窝",
  description: "",

  clientRouting: true,
  // Prefetch page JS chunks for links in the viewport so a tap only waits
  // for data. pageContext prefetch stays off: this Vike version throws in
  // its pageContext prefetch cache; lib/navigation-prefetch warms the HTTP
  // cache for pageContext JSON instead.
  prefetch: { staticAssets: "viewport", pageContext: false },
  passToClient: ["user", "unverifiedUser", "site", "locale", "rootInitialized", "registrationEnabled"],
  extends: [vikeVue],
};

export default config;
