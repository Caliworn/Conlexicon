// Browser checks (npm run check:e2e): each test starts its own server on a temporary data
// directory (scripts/test-server.mts). Use installed Edge by default. A cloud
// run can name its Chromium-family binary explicitly. Never download or skip.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/support/build.ts",
  // Let Node load ESM tools and the actual production generator. Playwright’s
  // CommonJS transform of a require() target would break import.meta.
  build: { external: ["**/*.mts", "**/dist/server/*.mjs"] },
  outputDir: ".tmp/e2e-results",
  timeout: 30000,
  expect: { timeout: 5000 },
  fullyParallel: true,
  workers: 4,
  reporter: "list",
  use: {
    ...(process.env.CONLEXICON_BROWSER_BIN
      ? { launchOptions: { executablePath: process.env.CONLEXICON_BROWSER_BIN } }
      : { channel: "msedge" }),
    headless: true,
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
  },
});
