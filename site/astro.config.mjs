import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'static',
  // The Content-Security-Policy in public/_headers allows no inline styles
  build: { inlineStylesheets: 'never' },
  // nor fonts as data: addresses
  vite: { build: { assetsInlineLimit: 0 } },
  devToolbar: { enabled: false },
});
