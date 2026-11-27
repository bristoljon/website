import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Writes sw.js from src/sw.js with this build's file list and a version hash of it.
const serviceWorker = () => ({
  name: 'contours-sw',
  apply: 'build',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html').sort();
    const pub = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];
    const all = [...files, ...pub];
    const version = createHash('sha256').update(all.join('\n')).digest('hex').slice(0, 10);
    const source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8')
      .replace('__VERSION__', version)
      .replace('__FILES__', JSON.stringify(all));
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  },
});

// base './' so the built site works from any path, e.g. bristoljon.uk/contours/
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022' },
  plugins: [serviceWorker()],
});
