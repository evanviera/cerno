import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

// Two pages: the desktop app (index.html) and the client viewer that the
// review service hosts for share links (viewer.html, built to dist-viewer/
// with `vite build --mode viewer`).
// On the dev server, /s/<id> (and /d/<id>, a delivery) opens the viewer, as they do on the review service.
const linkPages: Plugin = {
  name: "cerno-link-pages",
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url && /^\/[sd]\/[A-Za-z0-9_-]{16}\/?(\?|$)/.test(req.url)) req.url = "/viewer.html";
      next();
    });
  }
};

export default defineConfig(({ mode }) => ({
  plugins: [react(), linkPages],
  define: { __APP_VERSION__: JSON.stringify(version), __SELFTEST__: JSON.stringify(process.env.VITE_CERNO_SELFTEST ?? "") },
  clearScreen: false,
  server: { strictPort: true },
  // public/ only holds the demo project, which no build should carry.
  build:
    mode === "viewer"
      ? { copyPublicDir: false, outDir: "dist-viewer", chunkSizeWarningLimit: 900, rollupOptions: { input: { viewer: resolve(__dirname, "viewer.html") } } }
      : { copyPublicDir: false, outDir: "dist", chunkSizeWarningLimit: 900, rollupOptions: { input: { main: resolve(__dirname, "index.html") } } }
}));
