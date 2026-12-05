import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: [
        "shell/**/*.{ts,tsx}",
        "packages/**/*.{ts,tsx}",
        "main.tsx",
        "app.tsx",
        "packages.ts",
      ],
      exclude: ["**/*.test.ts", "main.tsx"],
      reportsDirectory: "../.cache/coverage/vitest",
      reporter: ["text-summary", "json-summary"],
    },
    include: [
      "shell/**/*.test.{ts,tsx}",
      "packages/**/*.test.{ts,tsx}",
      "../.pi/extensions/*/src/**/*.test.ts",
    ],
    exclude: ["**/node_modules/**", "**/dist/**"],
  },
});
