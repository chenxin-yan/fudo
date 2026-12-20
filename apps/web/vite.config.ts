import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { fumadocsMdx } from 'fumadocs-mdx/vite';
import { defineConfig } from 'vite-plus';

import { typecheck } from '../../vite.shared';

export default defineConfig({
  run: {
    tasks: {
      ...typecheck,
      'dev:task': { command: 'vp dev', cache: false },
      'build:task': { command: 'vp build', cache: false },
    },
  },
  server: {
    port: 3000,
  },
  plugins: [fumadocsMdx(), tailwindcss(), cloudflare({ viteEnvironment: { name: 'ssr' } }), tanstackStart(), react()],
  environments: {
    ssr: {
      // MDX adds these imports after Vite's scan. Prebundle them so the Worker doesn't reload mid-request.
      optimizeDeps: {
        include: ['fumadocs-core/source/schema', 'fumadocs-mdx/runtime/macro', 'fumadocs-core/server'],
      },
    },
  },
  resolve: {
    tsconfigPaths: true,
    alias: {
      tslib: 'tslib/tslib.es6.js',
    },
  },
});
