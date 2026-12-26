import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths, so the build works under a GitHub Pages project path.
  base: './',
  worker: { format: 'es' },
  build: { target: 'safari16.4' },
});
