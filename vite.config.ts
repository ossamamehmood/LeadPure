import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  // Version label is derived from the engine source at build time, never hand-typed.
  const probeSrc = fs.readFileSync(path.resolve(import.meta.dirname, 'engine/probe.mjs'), 'utf8');
  const engineVersion = (probeSrc.match(/const ENGINE_VERSION = '([^']+)'/) || [])[1];
  if (!engineVersion) throw new Error('ENGINE_VERSION not found in engine/probe.mjs');
  return {
    plugins: [react(), tailwindcss()],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
      __ENGINE_VERSION__: JSON.stringify(engineVersion),
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('node_modules/motion')) return 'motion';
            if (id.includes('node_modules/lucide-react')) return 'icons';
            if (id.includes('node_modules/react-virtuoso') || id.includes('node_modules/react-dropzone')) {
              return 'workspace-vendor';
            }
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify - file watching is disabled to prevent flickering during agent edits.
      hmr: false,
    },
  };
});
