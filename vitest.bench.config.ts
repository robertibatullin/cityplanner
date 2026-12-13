import { defineConfig } from "vitest/config";

/** The benchmark (npm run bench), apart from the test suite. */
export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["bench/**/*.bench.ts"],
    testTimeout: 600_000,
  },
});
