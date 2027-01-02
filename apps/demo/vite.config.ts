// The no-server demo page, built as static files for GitHub Pages (served under /AskDocs/).
//   pnpm --filter @askdocs/demo build:demo                     the real saved answers (data/answers.json)
//   DEMO_DATA=sample pnpm --filter @askdocs/demo build:demo    made-up sample data, for development only
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { STYLES } from '../widget/src/styles.ts';
import { validateDemoData } from './src/data.ts';

const here = import.meta.dirname;
const corpus = resolve(here, '../../evals/corpus');
const useSample = process.env.DEMO_DATA === 'sample';
const dataFile = resolve(here, useSample ? 'sample/answers.sample.json' : 'data/answers.json');

/** Adds the saved answers, the original documents and the widget's styles to the build output. */
function demoAssets(): Plugin {
  return {
    name: 'askdocs-demo-assets',
    generateBundle() {
      let raw: string;
      try {
        raw = readFileSync(dataFile, 'utf8');
      } catch {
        throw new Error(`No saved answers at ${dataFile}. Run evals/run-answers.ts --demo-out first.`);
      }
      const data = validateDemoData(JSON.parse(raw));
      if (data.sample && !useSample)
        throw new Error('data/answers.json is sample data; it must never be published.');
      if (!data.sample && useSample) throw new Error('The sample file is not marked as sample data.');
      this.emitFile({ type: 'asset', fileName: 'answers.json', source: JSON.stringify(data) });
      for (const name of readdirSync(corpus))
        this.emitFile({
          type: 'asset',
          fileName: `docs/${name}`,
          source: readFileSync(resolve(corpus, name)),
        });
      // The widget's own styles, as a file: the page's Content-Security-Policy allows no inline styles.
      this.emitFile({ type: 'asset', fileName: 'widget.css', source: STYLES });
    },
  };
}

export default defineConfig({
  root: here,
  base: '/AskDocs/',
  plugins: [demoAssets()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    // One small script and one stylesheet; no inline module-preload helper (the CSP forbids inline scripts).
    modulePreload: false,
    assetsInlineLimit: 0,
  },
});
