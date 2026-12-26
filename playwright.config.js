// Browser checks (npm run check:e2e): each test starts its own server on a temporary data
// directory (e2e/support/server.js). Use installed Edge by default. A cloud
// run can name its Chromium-family binary explicitly. Never download or skip.
const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "e2e",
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
