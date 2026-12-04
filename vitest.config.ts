import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["packages/web/src/**/*.{ts,tsx}", "packages/flow-web/src/**/*.{ts,tsx}"],
      exclude: ["**/*.test.ts", "packages/web/src/main.tsx", "packages/flow-web/src/main.tsx"],
      reportsDirectory: ".cache/coverage/vitest",
      reporter: ["text-summary", "json-summary"],
    },
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "legacy/**",
      "packages/memory/**",
      "packages/yue2/**",
      ".pi/**",
      ".agents/skills/**",
      "models/**",
    ],
  },
});
