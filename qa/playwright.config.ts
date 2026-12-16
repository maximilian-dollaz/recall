// Recall's UI/UX QA suite: every screen, every button, at desktop and iPhone sizes, in light and dark mode,
// against the QA twin (qa/boot.ts: the real app on a throwaway library, fake AI, no keys, no network).
//   bun run qa                    everything (WebKit = Safari for the iPhone runs)
//   bun run qa -- --project=iphone-light     one setup
//   QA_NO_WEBKIT=1 bun run qa     iPhone runs on Chromium (a machine without WebKit)
// Report: qa/report/index.html (screenshots of every screen attached). See qa/README.md.
import { defineConfig, devices } from "@playwright/test";

const SEEDED = Number(process.env.QA_PORT ?? 4504);
const EMPTY = SEEDED + 20;
const phone = process.env.QA_NO_WEBKIT ? { ...devices["iPhone 15"], browserName: "chromium" as const, defaultBrowserType: "chromium" as const } : devices["iPhone 15"];
// Desktop is a Mac, as Max's is, on every machine the suite runs on: pages that read the browser (Connectors offers
// the Mac shortcut to a Mac) must show the same thing in CI as on his desk.
const desktop = { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 860 },
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36" };

export default defineConfig({
  testDir: "tests",
  outputDir: "results",
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false, // one library per twin: tests that change it run in order
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { outputFolder: "report", open: "never" }], ["json", { outputFile: "results/results.json" }]],
  use: { baseURL: `http://127.0.0.1:${SEEDED}`, screenshot: "only-on-failure", trace: "off", actionTimeout: 8_000 },
  projects: [
    { name: "desktop-light", use: { ...desktop, colorScheme: "light" } },
    { name: "desktop-dark", use: { ...desktop, colorScheme: "dark" } },
    { name: "iphone-light", use: { ...phone, colorScheme: "light" } },
    { name: "iphone-dark", use: { ...phone, colorScheme: "dark" } },
  ],
  webServer: [
    { command: `QA_PORT=${SEEDED} bun boot.ts`, url: `http://127.0.0.1:${SEEDED + 16}/`, reuseExistingServer: !process.env.CI, timeout: 60_000, stdout: "ignore", stderr: "pipe" },
    { command: `QA_PORT=${EMPTY} bun boot.ts --empty`, url: `http://127.0.0.1:${EMPTY + 16}/`, reuseExistingServer: !process.env.CI, timeout: 60_000, stdout: "ignore", stderr: "pipe" },
  ],
});
