/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const API = process.env.API_URL || "http://localhost:8787";

export default defineConfig({
  plugins: [react()],
  server: {
    // Dev only: the Express API (npm run dev:api) serves /api and the public /oaw artifacts.
    proxy: { "/api": API, "/oaw": API },
  },
  test: {
    globals: true,
    projects: [
      { extends: true, test: { name: "web", environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"], setupFiles: ["src/test/setup.ts"] } },
      { extends: true, test: { name: "server", environment: "node", include: ["server/**/*.test.ts"]} },
    ],
  },
});
