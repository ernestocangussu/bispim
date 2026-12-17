import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Só o app do navegador. O Worker é empacotado pelo wrangler e serve dist/client.
export default defineConfig({
  root: 'src/client',
  publicDir: '../../public',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
  },
  server: {
    // `npm run dev:client` (opcional) usa a API do `wrangler dev`.
    proxy: { '/api': 'http://localhost:8787' },
  },
});
