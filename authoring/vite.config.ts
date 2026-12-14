import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  publicDir: false,
  server: { host: '127.0.0.1', port: 4321, strictPort: true },
  build: { outDir: 'dist' },
});
