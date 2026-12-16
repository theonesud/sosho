import react from "@vitejs/plugin-react";
import { defineConfig, type ProxyOptions } from "vite";
import { API_PREFIX } from "./shell/api/paths";
import { atlasDevPlugin } from "./vite-atlas-plugin";

const BACKEND_PORT = process.env.SOSHO_ENGINE_PORT || "3000";
const BACKEND_URL = process.env.SOSHO_ENGINE_URL || `http://127.0.0.1:${BACKEND_PORT}`;

function apiProxy(): Record<string, ProxyOptions> {
  const token = process.env.SOSHO_ENGINE_API_TOKEN;
  if (!token) {
    console.warn("SOSHO_ENGINE_API_TOKEN is not set. Workflow requests will return 401.");
  }
  const options: ProxyOptions = {
    target: BACKEND_URL,
    changeOrigin: true,
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  };
  return { [API_PREFIX]: options };
}

export default defineConfig({
  plugins: [react(), atlasDevPlugin()],
  server: {
    proxy: apiProxy(),
    // Vite 8.4.1: wait for in-place writes so the dev server never caches an empty module.
    watch: { awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 25 } },
  },
});
