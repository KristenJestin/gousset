import { defineConfig, devices } from "@playwright/test";

import { harness } from "./src/config";

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** The review's motions, filmed (issue #10): only the `motion-*` projects run them. */
const MOTION = /motion\.spec\.ts$/;

/**
 * A test in quarantine (AGENTS.md, "Testing"): tagged `@quarantine`, with its Feedback issue as an
 * annotation. Every run leaves it out, the required `e2e` check's among them, but CI's
 * `quarantine` workflow, which runs these alone (`E2E_QUARANTINE=only`).
 */
const QUARANTINE = /@quarantine/;

/** One recording project: Chromium, a width and a colour scheme, every test filmed. */
function recording(name: string, viewport: typeof DESKTOP, colorScheme: "light" | "dark") {
  return {
    name,
    testMatch: MOTION,
    use: {
      ...devices["Desktop Chrome"],
      viewport,
      colorScheme,
      reducedMotion: "no-preference" as const,
      video: { mode: "on" as const, size: viewport },
    },
  };
}

/**
 * Gousset's end-to-end harness (AGENTS.md, "Testing"): the built app, a database per worker, a
 * real browser. Locally one spec at a time (`pnpm e2e <file>`); CI runs the whole suite, sharded
 * (`pnpm e2e --shard=<i>/<n>`).
 */
export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results",
  globalSetup: "./src/global-setup.ts",
  globalTeardown: "./src/global-teardown.ts",
  fullyParallel: true,
  forbidOnly: harness.inCi,
  // A test that passes only on retry is a bug: recorded in Feedback and fixed, never retried.
  retries: 0,
  // Each worker runs its own app server and browser; two keep a shared machine usable.
  workers: 2,
  timeout: 30_000,
  grep: harness.quarantineOnly ? QUARANTINE : undefined,
  grepInvert: harness.quarantineOnly ? undefined : QUARANTINE,
  // In CI each shard keeps its HTML report (playwright-report/) as an artifact on failure, and
  // `github` annotates the pull request.
  reporter: harness.inCi ? [["github"], ["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    trace: "retain-on-failure",
    video: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "en-US",
    timezoneId: "Europe/Paris",
  },
  expect: {
    toHaveScreenshot: { animations: "disabled", caret: "hide" },
  },
  // A visual test names its screenshot with its theme (`month-dark`); browser and width come from
  // the project. A changed screenshot is reviewed in the pull request, never updated blindly.
  snapshotPathTemplate: "{testDir}/__screenshots__/{testFilePath}/{arg}-{projectName}{ext}",
  // WebKit joins for the phone layout once CI runs it (issue #40).
  // The functional projects run under reduced motion, which the app honours everywhere
  // (docs/design.md, "Motion"): nothing moves under a click or an assertion. A test whose
  // subject is motion asks for full motion first (`fullMotion`, src/moving.ts).
  // The `motion-*` projects film the review's motions in full; CI runs them in a job of their own,
  // or in the e2e shards of a run with every browser and width, and keeps the videos
  // (.github/workflows/ci.yml, `motion` and `e2e-shard`).
  projects: [
    {
      name: "chromium-desktop",
      testIgnore: MOTION,
      use: { ...devices["Desktop Chrome"], viewport: DESKTOP, reducedMotion: "reduce" },
    },
    {
      name: "chromium-phone",
      testIgnore: MOTION,
      use: { ...devices["Desktop Chrome"], viewport: PHONE, reducedMotion: "reduce" },
    },
    {
      name: "firefox-desktop",
      testIgnore: MOTION,
      use: { ...devices["Desktop Firefox"], viewport: DESKTOP, reducedMotion: "reduce" },
    },
    {
      name: "firefox-phone",
      testIgnore: MOTION,
      use: { ...devices["Desktop Firefox"], viewport: PHONE, reducedMotion: "reduce" },
    },
    // Temporary (#384): a subject's chip and the tab's bars 15 times in a row in each browser and
    // width; removed before merging.
    ...[
      { browser: "chromium", device: devices["Desktop Chrome"] },
      { browser: "firefox", device: devices["Desktop Firefox"] },
    ].flatMap(({ browser, device }) =>
      [
        { width: "desktop", viewport: DESKTOP },
        { width: "phone", viewport: PHONE },
      ].map(({ width, viewport }) => ({
        name: `${browser}-${width}-repeat`,
        testMatch: /subjects-operations\.spec\.ts$/,
        grep: /motion: a subject's chip fades in and out|probe \(#384\)/,
        repeatEach: 15,
        use: { ...device, viewport, reducedMotion: "reduce" as const },
      })),
    ),
    recording("motion-desktop-light", DESKTOP, "light"),
    recording("motion-desktop-dark", DESKTOP, "dark"),
    recording("motion-phone-light", PHONE, "light"),
    recording("motion-phone-dark", PHONE, "dark"),
  ],
});
