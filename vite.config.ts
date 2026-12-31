import { defineConfig } from 'vite';

/** The page that converts apps in the browser. It is static and works from any folder of a server. */
export default defineConfig({
  root: 'web',
  base: './',
  build: { outDir: '../dist-web', emptyOutDir: true },
});
