import { defineConfig } from "@playwright/test";

// Runs against the browser build (src/lib/mockBackend.ts stands in for the
// native side, with the demo project from scripts/make-demo-media.mjs) and the
// local review service. Set PW_CHROMIUM to use a preinstalled browser.
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:1461",
    viewport: { width: 1440, height: 900 },
    launchOptions: { executablePath: process.env.PW_CHROMIUM || undefined }
  },
  webServer: [
    {
      command: "npm run demo:media && npm run build:viewer && PORT=8791 npx tsx service/dev-server.ts",
      port: 8791,
      timeout: 120_000,
      reuseExistingServer: true
    },
    {
      command: "VITE_SERVICE_URL=http://127.0.0.1:8791 npx vite --host 127.0.0.1 --port 1461 --strictPort",
      url: "http://127.0.0.1:1461",
      reuseExistingServer: true
    }
  ]
});
