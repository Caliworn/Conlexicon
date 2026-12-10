// Browser checks (npm run check:e2e): each test starts its own server on a temporary data
// directory (e2e/support/server.js). They drive the installed Microsoft Edge, so no browser is
// downloaded; without Edge the run fails instead of skipping.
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
    channel: "msedge",
    headless: true,
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
  },
});
