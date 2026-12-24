import { defineConfig } from 'vite';

export default defineConfig({
  base: '/satellite-map/',
  worker: { format: 'es' },
  build: { target: 'esnext' },
});
