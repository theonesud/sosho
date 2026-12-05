import react from "@vitejs/plugin-react";
import { defineConfig, type ProxyOptions } from "vite";
import { API_PREFIX } from "./src/api/paths";

const FLOW_PORT = process.env.SOSHO_ENGINE_PORT || "3000";
const FLOW_URL = process.env.SOSHO_ENGINE_URL || `http://127.0.0.1:${FLOW_PORT}`;

function flowProxy(): Record<string, ProxyOptions> {
  const token = process.env.SOSHO_ENGINE_API_TOKEN;
  if (!token) {
    console.warn("SOSHO_ENGINE_API_TOKEN is not set. Flow requests will return 401.");
  }
  const options: ProxyOptions = {
    target: FLOW_URL,
    changeOrigin: true,
    rewrite: (path) => path.slice(API_PREFIX.length),
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  };
  return { [API_PREFIX]: options };
}

export default defineConfig({
  plugins: [react()],
  server: { proxy: flowProxy() },
});
