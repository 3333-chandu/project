// End-to-end tests: the production build (vite preview) against a real backend with an
// isolated data folder and the silent narration engine.
//
//   npm run test:e2e                 # uses installed Microsoft Edge locally
//   E2E_BROWSER=chromium npm run test:e2e   # Playwright's Chromium (used in CI)
//   E2E_BASE_URL=http://localhost:8080 npm run test:e2e
//                                    # test an already running deployment (e.g. Docker);
//                                    # it must start with an empty library
import { defineConfig, devices } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, "../backend");
const python =
  process.env.E2E_PYTHON ||
  (process.platform === "win32" ? path.join(backendDir, ".venv/Scripts/python.exe") : path.join(backendDir, ".venv/bin/python"));

const API_PORT = Number(process.env.E2E_API_PORT || 8012);
const WEB_PORT = Number(process.env.E2E_WEB_PORT || 4183);
export const E2E_DATA_DIR = path.join(here, "e2e/.data");

const external = process.env.E2E_BASE_URL;
const browser = process.env.E2E_BROWSER || (process.platform === "win32" ? "msedge" : "chromium");

export default defineConfig({
  testDir: "e2e",
  globalSetup: external ? undefined : "./e2e/global-setup.js",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false, // tests share one backend and data folder
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: external || `http://127.0.0.1:${WEB_PORT}`,
    trace: "retain-on-failure",
    ...(browser === "chromium" ? devices["Desktop Chrome"] : { channel: browser }),
    viewport: { width: 1400, height: 900 },
  },
  webServer: external ? undefined : [
    {
      command: `"${python}" -m uvicorn app.main:app --port ${API_PORT}`,
      cwd: backendDir,
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        READLESS_DATA_DIR: E2E_DATA_DIR,
        READLESS_TTS_ENGINE: "silent",
        READLESS_CORS_ORIGINS: `http://127.0.0.1:${WEB_PORT}`,
      },
    },
    {
      command: `npm run build && npx vite preview --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      cwd: here,
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { VITE_API_PROXY: `http://127.0.0.1:${API_PORT}` },
    },
  ],
});
