import { defineConfig, devices } from "@playwright/test";

// Not Vite's default preview port (4173): another project on the same machine may already be using that.
const PORT = Number(process.env.E2E_PORT ?? 4783);
const isCi = Boolean(process.env.CI);

/**
 * Browser tests run against the production build, on a fake clock (see e2e/support/app.ts),
 * in one fixed locale and timezone so formatted dates and times are the same on every machine.
 */
export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results/playwright",
  fullyParallel: true,
  forbidOnly: isCi,
  retries: isCi ? 1 : 0,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
    ["json", { outputFile: "test-results/playwright.json" }],
    ...(isCi ? [["github"] as const] : []),
  ],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "en-US",
    timezoneId: "America/Los_Angeles",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "app",
      testIgnore: /readme-screenshot/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "screenshot",
      testMatch: /readme-screenshot/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
    },
  ],
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    // Never reuse a server: one left running would serve an old build and the tests would pass or fail against stale code.
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
