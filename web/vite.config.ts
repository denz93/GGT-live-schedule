import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const packages = join(import.meta.dirname, '../node_modules');
/** The text reader's program for three generations of browsers, and its language data. They come from our own address, not from another site. */
const OCR_FILES = new Map([
  ['worker.min.js', 'tesseract.js/dist/worker.min.js'],
  ...['', '-simd', '-relaxedsimd'].map((s): [string, string] => [`tesseract-core${s}-lstm.wasm.js`, `tesseract.js-core/tesseract-core${s}-lstm.wasm.js`]),
  ['eng.traineddata.gz', '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'],
]);
const ocrFiles: Plugin = {
  name: 'ocr-files',
  configureServer(server) {
    server.middlewares.use('/ocr', (request, response, next) => {
      const file = OCR_FILES.get(request.url!.slice(1));
      if (!file) return next();
      if (file.endsWith('.js')) response.setHeader('content-type', 'text/javascript');
      response.end(readFileSync(join(packages, file)));
    });
  },
  generateBundle() {
    for (const [name, file] of OCR_FILES) this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: readFileSync(join(packages, file)) });
  },
};

/** Writes the service worker with the list of files it keeps. Older browsers' fonts and other alphabets are left out, and so is what only an upload needs. */
const serviceWorker: Plugin = {
  name: 'service-worker',
  apply: 'build',
  writeBundle({ dir }, bundle) {
    const files = Object.entries(bundle).filter(([f, item]) => (/\.(js|css)$/.test(f) && !f.startsWith('ocr/') && !(item.type === 'chunk' && item.isDynamicEntry)) || /-latin-\d+-normal-.*\.woff2$/.test(f)).map(([f]) => f).sort();
    const source = readFileSync(join(import.meta.dirname, 'sw.js'), 'utf8');
    const version = createHash('sha256').update(source).update(readFileSync(join(dir!, 'index.html'))).digest('hex').slice(0, 12);
    writeFileSync(join(dir!, 'sw.js'), source.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(['./', ...files])));
  },
};

export default defineConfig({
  root: import.meta.dirname,
  // Relative addresses, because GitHub Pages serves the site from a folder.
  base: './',
  plugins: [react(), ocrFiles, serviceWorker],
  build: { outDir: '../dist', emptyOutDir: true },
  // The site also uses files in ../src and ../node_modules.
  server: { fs: { allow: ['..'] }, proxy: { '/api': 'http://localhost:8787' } },
});
