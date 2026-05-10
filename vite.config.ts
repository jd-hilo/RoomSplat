import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';

const certPath = path.resolve('certs/roomsplat-dev.pem');
const keyPath = path.resolve('certs/roomsplat-dev-key.pem');
const useHttps = process.env.DEV_HTTPS === 'true' && fs.existsSync(certPath) && fs.existsSync(keyPath);

export default defineConfig({
  root: 'client',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'client/src')
    }
  },
  server: {
    https: useHttps ? {
      cert: fs.readFileSync(certPath),
      key: fs.readFileSync(keyPath)
    } : undefined,
    proxy: {
      '/api': 'http://localhost:8787',
      '/uploads': 'http://localhost:8787',
      '/generated': 'http://localhost:8787',
      '/supersplat': 'http://localhost:8787'
    }
  },
  build: {
    outDir: '../dist/client',
    emptyOutDir: true
  }
});
