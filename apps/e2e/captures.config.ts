import { defineConfig, devices } from "@playwright/test";

/**
 * The README's screenshots (#581), made by `tools/readme-captures/run.sh`: the end-to-end harness's
 * built app, template database and clocks, one worker, Chromium at one desktop width, in dark mode
 * and under reduced motion, headless. Not a test suite: CI's `readme-captures` workflow runs it
 * twice and compares the pictures.
 */
export default defineConfig({
  testDir: "./captures",
  testMatch: /\.capture\.ts$/,
  outputDir: "./test-results/captures",
  globalSetup: "./src/global-setup.ts",
  globalTeardown: "./src/global-teardown.ts",
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "Europe/Paris",
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "readme" }],
});
