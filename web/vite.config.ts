import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite dev server proxies API + media to the zero-dependency Node server (default :8787).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/media': 'http://127.0.0.1:8787',
      '/examples': 'http://127.0.0.1:8787',
    },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1100,
  },
});
