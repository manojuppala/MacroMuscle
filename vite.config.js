import { defineConfig } from "vite";

export default defineConfig({
  // Static assets (sw.js, foods.json, icons, manifest, etc.) are served
  // as-is from public/ at the root URL in dev, and copied to dist/ in build.
  publicDir: "public",

  build: {
    outDir: "dist",
    emptyOutDir: true,
  },

  server: {
    // Keep port consistent with the old serve.mjs for muscle memory.
    port: 4173,
  },

  preview: {
    port: 4173,
  },
});
