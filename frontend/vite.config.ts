import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

import { koiosUrl, type Network } from "../off-chain/src/provider.ts";

export default defineConfig(({ mode }) => {
  const network = (loadEnv(mode, "..", "CARDANO_NETWORK").CARDANO_NETWORK || "preprod") as Network;
  const token = (loadEnv(mode, ".", "KOIOS_TOKEN").KOIOS_TOKEN ?? "").trim();
  const koios: Record<string, ProxyOptions> = {
    "/koios": {
      target: koiosUrl(network),
      changeOrigin: true,
      rewrite: (path) => path.slice("/koios".length),
      configure: (proxy) =>
        proxy.on("proxyReq", (req) =>
          token ? req.setHeader("authorization", `Bearer ${token}`) : req.removeHeader("authorization"),
        ),
    },
  };
  return {
    envDir: "..",
    envPrefix: ["CARDANO_NETWORK"],
    plugins: [react(), tailwindcss(), nodePolyfills()],
    server: { fs: { allow: [".."] }, proxy: koios },
    preview: { proxy: koios },
    resolve: {
      alias: { "haba-off-chain": fileURLToPath(new URL("../off-chain/src/index.ts", import.meta.url)) },
      dedupe: ["@meshsdk/core"],
    },
    test: { setupFiles: ["src/test.setup.ts"] },
  };
});
