import { defineConfig } from 'vite';

// One self-contained file, wrapped in a function so nothing leaks into the host page's globals.
export default defineConfig({
  build: {
    lib: { entry: 'src/main.ts', formats: ['iife'], name: 'AskDocsWidget', fileName: () => 'widget.js' },
    target: 'es2020',
    minify: true,
    sourcemap: false,
    outDir: 'dist',
    emptyOutDir: true,
  },
});
