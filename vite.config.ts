import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';
import { pointlessTavernApiPlugin } from './server/api-plugin.ts';

export default defineConfig({
  plugins: [solid(), pointlessTavernApiPlugin()],
  clearScreen: false,
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    watch: {
      ignored: ['**/src-tauri/**', '**/user/data/**'],
    },
  },
  build: {
    target: 'esnext',
    outDir: 'dist',
    emptyOutDir: true,
  },
});
