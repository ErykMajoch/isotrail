import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://isotrail.erykmajoch.com',
  output: 'static',
  // Pages as about.html, which the host serves at /about. The
  // Content-Security-Policy in public/_headers allows no inline styles
  build: { format: 'file', inlineStylesheets: 'never' },
  // nor fonts as data: addresses
  vite: { build: { assetsInlineLimit: 0 } },
  devToolbar: { enabled: false },
});
