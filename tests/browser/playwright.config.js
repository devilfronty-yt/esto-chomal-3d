import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "room-session.spec.js",
  timeout: 30000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    browserName: "chromium",
    headless: true
  },
  webServer: [
    {
      command: "python3 -m http.server 4173 --bind 127.0.0.1 --directory ../..",
      url: "http://127.0.0.1:4173/tests/browser/room-session.html",
      reuseExistingServer: !process.env.CI,
      timeout: 30000
    },
    {
      command: "../../multiplayer/worker/node_modules/.bin/wrangler dev --config ../../multiplayer/worker/wrangler.test.jsonc --port 8787 --ip 127.0.0.1 --local",
      url: "http://127.0.0.1:8787/health",
      reuseExistingServer: !process.env.CI,
      timeout: 120000
    }
  ]
});
