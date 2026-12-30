import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// Admin panel: served by the Node server at /admin. `npm run admin:dev` proxies /api to the server on :8080.
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "/admin/",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false },
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8080", "/uploads": "http://127.0.0.1:8080", "/products": "http://127.0.0.1:8080" } },
});
