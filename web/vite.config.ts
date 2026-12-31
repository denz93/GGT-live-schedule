import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Writes the service worker with the list of files it keeps. Older browsers' fonts and other alphabets are left out. */
const serviceWorker: Plugin = {
  name: 'service-worker',
  apply: 'build',
  writeBundle({ dir }, bundle) {
    const files = Object.keys(bundle).filter((f) => /\.(js|css)$/.test(f) || /-latin-\d+-normal-.*\.woff2$/.test(f)).sort();
    const source = readFileSync(join(import.meta.dirname, 'sw.js'), 'utf8');
    const version = createHash('sha256').update(source).update(readFileSync(join(dir!, 'index.html'))).digest('hex').slice(0, 12);
    writeFileSync(join(dir!, 'sw.js'), source.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(['./', ...files])));
  },
};

export default defineConfig({
  root: import.meta.dirname,
  // Relative addresses, because GitHub Pages serves the site from a folder.
  base: './',
  plugins: [react(), serviceWorker],
  build: { outDir: '../dist', emptyOutDir: true },
  // The site also uses files in ../src and ../node_modules.
  server: { fs: { allow: ['..'] }, proxy: { '/api': 'http://localhost:8787' } },
});
