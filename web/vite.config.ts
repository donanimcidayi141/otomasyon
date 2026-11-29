import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

export default defineConfig({
  plugins: [preact()],
  base: "/",
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/health": "http://127.0.0.1:3000",
      "/auth": "http://127.0.0.1:3000",
      "/jobs": "http://127.0.0.1:3000",
      "/settings": "http://127.0.0.1:3000",
    },
  },
});
