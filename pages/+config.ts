import type { Config } from "vike/types";
import vikeVue from "vike-vue/config";

// Default config (can be overridden by pages)
// https://vike.dev/config

const config: Config = {
  title: "活着的小窝",
  description: "",

  passToClient: ["user", "unverifiedUser", "site", "locale", "rootInitialized", "registrationEnabled"],
  extends: [vikeVue],
};

export default config;
