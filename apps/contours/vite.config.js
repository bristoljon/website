import { defineConfig } from 'vite';

// base './' so the built site works from any path, e.g. bristoljon.uk/contours/
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
