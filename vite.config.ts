import { defineConfig } from "vitest/config";

export default defineConfig({
  // Assets linked relative to the page, so the build runs from any folder (GitHub Pages serves it at /cityplanner/).
  base: "./",
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
  },
});
