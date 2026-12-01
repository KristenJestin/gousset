import { defineConfig, devices } from "@playwright/test";

// The theme's browser checks run against Storybook, headless, one at a time. The app's own
// end-to-end harness (the built app, Postgres) lives elsewhere; this only needs the stories.
// They run on a fresh static build: the dev server re-optimises its dependencies on a first
// visit and reloads the page under the test.
const PORT = 6106;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: "list",
  outputDir: "test-results",
  globalSetup: "./e2e/global-setup.ts",
  // Reference screenshots, one set per browser and platform: font rendering differs between them.
  snapshotPathTemplate: "{testDir}/__screenshots__/{projectName}-{platform}/{arg}{ext}",
  expect: {
    toHaveScreenshot: { animations: "disabled", caret: "hide", scale: "css" },
  },
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: "**/lint.e2e.ts" },
    { name: "firefox", use: { ...devices["Desktop Firefox"] }, testIgnore: "**/lint.e2e.ts" },
    { name: "phone", use: { ...devices["Pixel 7"] }, testIgnore: "**/lint.e2e.ts" },
    // Temporary (#382): the summary's jump of counts 15 times in a row in each browser; removed
    // before merging.
    ...[
      { name: "chromium-repeat", device: devices["Desktop Chrome"] },
      { name: "firefox-repeat", device: devices["Desktop Firefox"] },
      { name: "phone-repeat", device: devices["Pixel 7"] },
    ].map(({ name, device }) => ({
      name,
      use: { ...device },
      testMatch: "**/import.e2e.ts",
      grep: /its counts jump under reduced motion|probe #382/,
      repeatEach: 15,
    })),
    // `vp lint` on a page: no browser, run once.
    { name: "lint", testMatch: "**/lint.e2e.ts" },
  ],
  webServer: {
    command: `storybook build --quiet && vp preview --outDir storybook-static --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
