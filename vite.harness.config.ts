import { defineConfig } from 'vite';

export default defineConfig({
  root: 'test/harness',
  base: './',
  publicDir: '../../public',
  build: { outDir: '/tmp/harness-dist', emptyOutDir: true, target: 'es2022' },
});
