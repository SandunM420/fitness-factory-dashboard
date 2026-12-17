import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const here = path.dirname(fileURLToPath(import.meta.url));
const storefrontPublic = path.join(here, '..', 'storefront', 'public');

const MIME = {
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.avif': 'image/avif', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.txt': 'text/plain', '.xml': 'application/xml',
};

// Product photos are stored as root-relative URLs (/product-packshots/X.webp)
// and live in the storefront's public folder. In production the two apps are
// assembled into one site — the storefront at the root, the admin under /admin
// — so those URLs resolve from either. In dev the admin runs on its own Vite
// server, whose public folder is empty, so the editor would show broken
// pictures for every product the shop displays fine. Serve the storefront's
// public folder here so dev matches production.
const storefrontAssets = () => ({
  name: 'storefront-public-assets',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = (req.url || '').split('?')[0];
      let file;
      try {
        file = path.resolve(storefrontPublic, '.' + decodeURIComponent(url));
      } catch {
        return next(); // malformed percent-encoding
      }
      // Never serve outside the storefront's public folder.
      if (file !== storefrontPublic && !file.startsWith(storefrontPublic + path.sep)) return next();
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
      res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
      return fs.createReadStream(file).pipe(res);
    });
  },
});

// The dev server proxies /api to the Node API, so the browser never needs
// to know the API host — and never sees database credentials.
export default defineConfig({
  base: '/admin/',
  plugins: [react(), storefrontAssets()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:4000' },
  },
});
