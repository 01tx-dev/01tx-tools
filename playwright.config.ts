import { defineConfig } from "@playwright/test";

const port = 3012;
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://localhost:${port}`,
    // Uses the Chrome that is already installed. CI installs the matching Chromium.
    channel: process.env.CI ? undefined : "chrome",
    permissions: ["clipboard-read", "clipboard-write"],
    trace: "retain-on-failure",
  },
  webServer: { command: `npm run preview -w app -- --port ${port} --strictPort --host localhost`, url: `http://localhost:${port}`, reuseExistingServer: false },
});
