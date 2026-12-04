import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:8000", changeOrigin: false } },
  },
  // `vite preview` serves the production build for the temporary public tunnel (see scripts/public-tunnel.sh).
  preview: {
    host: "127.0.0.1",
    port: Number(process.env.PC_WEB_PORT ?? 4173),
    strictPort: true,
    allowedHosts: [".trycloudflare.com", ".lhr.life"],
    proxy: { "/api": { target: process.env.PC_API_ORIGIN ?? "http://127.0.0.1:8100", changeOrigin: false } },
    headers: {
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "Strict-Transport-Security": "max-age=86400",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    },
  },
  build: { sourcemap: false, chunkSizeWarningLimit: 800 },
});
