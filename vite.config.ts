import { defineConfig } from 'vite';

// 铜鼓分型系统：纯 TypeScript + OpenCV.js + Web Worker
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 4000,
  },
  server: {
    host: '127.0.0.1',
    port: 5180,
  },
  worker: {
    format: 'es',
  },
});
