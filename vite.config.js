import { defineConfig } from 'vite';

// Untuk GitHub Pages situs disajikan di /<nama-repo>/. Ubah via env BASE_PATH bila perlu.
export default defineConfig({
  base: process.env.BASE_PATH || '/',
});
