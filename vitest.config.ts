import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["packages/flow-web/src/**/*.{ts,tsx}"],
      exclude: ["**/*.test.ts", "packages/flow-web/src/main.tsx"],
      reportsDirectory: ".cache/coverage/vitest",
      reporter: ["text-summary", "json-summary"],
    },
    include: ["packages/flow-web/src/**/*.test.{ts,tsx}", ".pi/extensions/*/src/**/*.test.ts"],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "packages/memory/**",
      "packages/yue2/**",
      ".agents/skills/**",
      "models/**",
    ],
  },
});
