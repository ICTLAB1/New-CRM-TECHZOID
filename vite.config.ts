import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath, URL } from "node:url";

export default defineConfig(({ mode }) => {
/* The subscription edition (`--mode saas`) is installed under its own
   product name; TechZoid's own build is unchanged. */
const env = loadEnv(mode, process.cwd(), "VITE_");
const saas = env.VITE_SAAS === "on";
const product = env.VITE_PRODUCT_NAME || "ZoidFlow";
const appUrl = String(env.VITE_APP_URL ?? "").replace(/\/+$/, "");
return {
  plugins: [
    saas && {
      name: "saas-title",
      transformIndexHtml: (html: string) => html
        .replace(/<title>[^<]*<\/title>/, `<title>${product}</title>`)
        .replace(/(apple-mobile-web-app-title" content=")[^"]*/, `$1${product}`)
        .replace('href="/favicon.png"', 'href="/saas/zoidflow-icon-64.png"')
        .replace('href="/apple-touch-icon.png"', 'href="/saas/zoidflow-icon-180.png"')
        /* The CRM's address is app.zoidflow.com; anyone arriving on the
           Azure default address is sent there, keeping the path and ?w=. */
        .replace("<head>", appUrl
          ? `<head>\n<script>if(/\\.azurestaticapps\\.net$/.test(location.hostname))location.replace(${JSON.stringify(appUrl)}+location.pathname+location.search+location.hash)</script>`
          : "<head>"),
    },
    react(),
    /* THE CRM AS AN APP. Installable from the browser on iPhone and Android
       (Add to Home Screen / Install app), opens full-screen with its own
       icon, and opens with no network: the service worker keeps the app
       itself, and src/data/offline.ts keeps the data and the changes made
       while offline. The API is never cached here — data goes through the
       offline layer, which knows what is safe to show. */
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "auto",
      includeAssets: ["favicon.png", "apple-touch-icon.png"],
      manifest: {
        name: saas ? product : "TechZoid CRM",
        short_name: saas ? product : "TechZoid",
        description: saas ? "Sales, quotations, orders and invoices." : "TechZoid sales, quotations, orders and invoices.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#EEF1F6",
        theme_color: saas ? "#072B4E" : "#0176D3",
        icons: saas ? [
          { src: "/saas/zoidflow-icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/saas/zoidflow-icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/saas/zoidflow-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ] : [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg,woff2}"],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
    }),
  ],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    outDir: "dist",
    /* NOT in production. Source maps are 6.5MB of an 8.5MB deploy — more
       than three times the app itself — and they publish the complete
       readable TypeScript source, comments and all, at a guessable URL next
       to every bundle. Neither is something to ship to a customer-facing
       site. `npx vite build --sourcemap` still produces them when a
       production bug actually needs one. */
    sourcemap: false,
  },
  /* Test configuration lives in vitest.config.ts, which takes precedence
     over this file. Keeping a second copy here is how the two drift. */
};
});
