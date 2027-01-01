import { readdirSync, readFileSync } from 'node:fs';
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

// O leitor de PDF (pdf.js) vai como o pacote o publica, com os avisos de licença, numa pasta com a versão no nome: o
// service worker guarda o que está em /assets/ até a versão do app mudar. Só o que o app usa, sem WebAssembly.
const PACOTE_PDFJS = new URL('./node_modules/pdfjs-dist/', import.meta.url);
const { version: VERSAO_PDFJS } = JSON.parse(readFileSync(new URL('package.json', PACOTE_PDFJS), 'utf8')) as {
  version: string;
};
const PASTA_PDFJS = `assets/pdfjs-${VERSAO_PDFJS}/`;

/** Nome na pasta publicada → caminho no pacote. */
function arquivosDoPdfjs(): Map<string, string> {
  const arquivos = new Map([
    ['LICENSE', 'LICENSE'],
    ['pdf.min.mjs', 'legacy/build/pdf.min.mjs'],
    ['pdf.worker.min.mjs', 'legacy/build/pdf.worker.min.mjs'],
  ]);
  for (const pasta of ['cmaps', 'standard_fonts']) {
    for (const nome of readdirSync(new URL(pasta, PACOTE_PDFJS))) arquivos.set(`${pasta}/${nome}`, `${pasta}/${nome}`);
  }
  // Imagens JPEG 2000 e JBIG2.
  for (const nome of [
    'openjpeg_nowasm_fallback.js',
    'LICENSE_OPENJPEG',
    'LICENSE_PDFJS_OPENJPEG',
    'jbig2_nowasm_fallback.js',
    'LICENSE_JBIG2',
    'LICENSE_PDFJS_JBIG2',
  ]) {
    arquivos.set(`wasm/${nome}`, `wasm/${nome}`);
  }
  return arquivos;
}

function leitorDePdf(): Plugin {
  const ler = (caminho: string) => readFileSync(new URL(caminho, PACOTE_PDFJS));
  return {
    name: 'bispim-leitor-de-pdf',
    generateBundle() {
      for (const [nome, caminho] of arquivosDoPdfjs())
        this.emitFile({ type: 'asset', fileName: PASTA_PDFJS + nome, source: ler(caminho) });
    },
    // `npm run dev:client`
    configureServer(servidor) {
      const arquivos = arquivosDoPdfjs();
      servidor.middlewares.use(`/${PASTA_PDFJS}`, (pedido, resposta, seguir) => {
        const nome = (pedido.url ?? '').replace(/^\/|\?.*$/g, '');
        const caminho = arquivos.get(nome);
        if (caminho === undefined) return seguir();
        resposta.setHeader('content-type', /\.m?js$/.test(nome) ? 'text/javascript' : 'application/octet-stream');
        resposta.end(ler(caminho));
      });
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
    plugins: [react(), tailwindcss(), leitorDePdf(), teste && nomeDoAmbienteTeste()],
    define: {
      __AMBIENTE_TESTE__: JSON.stringify(teste),
      __PASTA_PDFJS__: JSON.stringify(`/${PASTA_PDFJS}`),
      __ARQUIVOS_PDFJS__: JSON.stringify([...arquivosDoPdfjs().keys()]),
    },
    build: {
      outDir: teste ? '../../dist/client-teste' : '../../dist/client',
      emptyOutDir: true,
      // Os avisos de licença (`@license`) vão junto do código que copiou deles.
      rolldownOptions: { output: { comments: { legal: true } } },
    },
    server: {
      // `npm run dev:client` (opcional) usa a API do `wrangler dev`.
      proxy: { '/api': 'http://localhost:8787' },
    },
  };
});
