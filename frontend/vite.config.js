import http from "node:http";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development (and `vite preview`), /api requests are proxied to the FastAPI server
// so the browser sees a single origin. Override the target with VITE_API_PROXY.
const apiProxy = {
  "/api": {
    target: process.env.VITE_API_PROXY || "http://127.0.0.1:8000",
    changeOrigin: true,
    // Uvicorn closes idle connections after 5 s. Reusing one at that moment leaves the
    // request hanging, so open a new connection for each.
    agent: new http.Agent({ keepAlive: false }),
  },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: apiProxy },
  preview: { proxy: apiProxy },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.js"],
    // Browser end-to-end tests run separately with Playwright (npm run test:e2e).
    exclude: ["e2e/**", "node_modules/**"],
    coverage: {
      provider: "v8",
      // Count every source file, including ones no test imports yet.
      include: ["src/**/*.{js,jsx}"],
      exclude: ["src/**/*.test.{js,jsx}", "src/test/**", "src/main.jsx"],
      reporter: ["text-summary", "html"],
      thresholds: { lines: 85, functions: 80, branches: 75, statements: 85 },
    },
  },
});
