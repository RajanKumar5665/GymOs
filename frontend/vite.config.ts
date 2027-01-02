import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// One app, three surfaces chosen by hostname:
//   vendor.localhost:5173    → vendor console
//   <gym>.localhost:5173     → gym dashboard (+ /kiosk entrance screen)
//   localhost:5173           → landing page
// /api is proxied to Express with the original Host header.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': '/src' } },
  server: {
    port: 5173,
    host: true,
    allowedHosts: ['.localhost'],
    proxy: {
      '/api': { target: 'http://127.0.0.1:4000', changeOrigin: false, xfwd: true },
      '/member-app': { target: 'http://127.0.0.1:4000', changeOrigin: false, xfwd: true },
    },
  },
});
