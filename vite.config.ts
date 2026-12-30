import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';
import { createReadStream, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Development aid: with OPENMASTER_DISC=<path to your own disc image> (environment or .env.local), the dev server exposes it at
 * /__disc so `index.html?disc=/__disc` can import it without a file picker. Never part of a build.
 */
function devDisc(): Plugin {
  return {
    name: 'openmaster-dev-disc',
    apply: 'serve',
    configureServer(server) {
      const path = process.env.OPENMASTER_DISC || loadEnv('development', server.config.root, 'OPENMASTER_').OPENMASTER_DISC;
      if (!path) return;
      server.middlewares.use('/__disc', (_req, res) => {
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', statSync(path).size);
        createReadStream(path).pipe(res);
      });
    },
  };
}

const page = (name: string) => fileURLToPath(new URL(`./${name}.html`, import.meta.url));

export default defineConfig({
  // Relative URLs, so the build works from any path (GitHub Pages serves it under /<repo>/).
  base: './',
  plugins: [devDisc()],
  build: {
    target: 'es2022',
    rollupOptions: { input: { index: page('index'), play: page('play'), workshop: page('workshop') } },
  },
});
