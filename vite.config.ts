import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { textos, textosAmbienteTeste } from './src/shared/textos.ts';

const MANIFEST = 'manifest.webmanifest';

/** Troca o nome do app no título, no nome sugerido para o ícone e no manifest. */
function nomeDoAmbienteTeste(): Plugin {
  const nome = textosAmbienteTeste.titulo;
  const trocar = (html: string, de: string, para: string) => {
    if (!html.includes(de)) throw new Error(`build de teste: "${de}" não encontrado no index.html.`);
    return html.replace(de, para);
  };
  return {
    name: 'bispim-nome-do-ambiente-teste',
    apply: 'build',
    transformIndexHtml(html) {
      const meta = (conteudo: string) => `<meta name="apple-mobile-web-app-title" content="${conteudo}" />`;
      const comTitulo = trocar(html, `<title>${textos.app.titulo}</title>`, `<title>${nome}</title>`);
      return trocar(comTitulo, meta(textos.app.titulo), meta(nome));
    },
    // Gravado depois da cópia de public/, no lugar do manifest de produção.
    generateBundle() {
      const original = readFileSync(new URL(`./public/${MANIFEST}`, import.meta.url), 'utf8');
      const manifest = { ...(JSON.parse(original) as Record<string, unknown>), name: nome, short_name: nome };
      this.emitFile({ type: 'asset', fileName: MANIFEST, source: `${JSON.stringify(manifest, null, 2)}\n` });
    },
  };
}

// Só o app do navegador. O Worker é empacotado pelo wrangler e serve a pasta do build.
// `vite build` gera a produção em dist/client; `vite build --mode teste` gera o ambiente de teste em
// dist/client-teste. Pastas separadas, para um build nunca ser publicado no lugar do outro.
export default defineConfig(({ mode }) => {
  const teste = mode === 'teste';
  return {
    root: 'src/client',
    publicDir: '../../public',
    plugins: [react(), tailwindcss(), teste && nomeDoAmbienteTeste()],
    define: { __AMBIENTE_TESTE__: JSON.stringify(teste) },
    build: {
      outDir: teste ? '../../dist/client-teste' : '../../dist/client',
      emptyOutDir: true,
    },
    server: {
      // `npm run dev:client` (opcional) usa a API do `wrangler dev`.
      proxy: { '/api': 'http://localhost:8787' },
    },
  };
});
