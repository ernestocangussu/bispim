import { expect, test } from './helpers';
import { ORIGEM_TESTE, TEM_SERVIDOR_TESTE } from './i01-apoio';

// F16, PR 2b (P133 e esclarecimento 10): /assets/ servido de verdade, nos dois builds. Só pedidos, sem tela.
// O `no-cache` de /assets/ no build de produção: f16-publicacao.passkey.spec.ts.

test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'não depende do tamanho da tela');
});

const LEITOR = '/assets/pdfjs-6.5.438';
const ORIGENS = ['produção', ...(TEM_SERVIDOR_TESTE ? ['teste'] : [])];

for (const ambiente of ORIGENS)
  test.describe(`build de ${ambiente}`, () => {
    const origem = (baseURL?: string) => (ambiente === 'teste' ? ORIGEM_TESTE : baseURL!);

    test(`P133: arquivo que não existe em /assets/ → 404 sem HTML (${ambiente})`, async ({ page, baseURL }) => {
      const o = origem(baseURL);
      const inicio = await page.request.get(`${o}/`);
      const etag = inicio.headers()['etag'];
      expect(etag, 'controle: a tela inicial tem ETag').toBeTruthy();
      const navegacao = { accept: 'text/html,application/xhtml+xml', 'sec-fetch-mode': 'navigate' };
      for (const caminho of [
        '/assets/index-VersaoAntiga.js',
        '/assets/index-VersaoAntiga.css',
        '/assets/index.html',
        '/assets/pasta/x.woff2',
        '/assets/sem-extensao',
        '/assets/',
        `${LEITOR}/nao-existe.mjs`,
        '/assets/pdfjs-1.0.0/pdf.min.mjs',
        '/assets/index-VersaoAntiga.js?v=1',
      ])
        for (const [jeito, headers] of Object.entries<Record<string, string>>({
          simples: {},
          'com o ETag da tela inicial': { 'if-none-match': etag! },
          'com If-None-Match: *': { 'if-none-match': '*' },
          navegação: navegacao,
        }))
          for (const method of ['GET', 'HEAD']) {
            const onde = `${method} ${caminho} ${jeito}`;
            const r = await page.request.fetch(`${o}${caminho}`, { method, headers, maxRedirects: 0 });
            expect(r.status(), onde).toBe(404);
            expect(r.headers()['content-type'] ?? '', onde).not.toContain('html');
            expect(await r.text(), onde).not.toMatch(/<!doctype|<html/i);
            expect(r.headers()['x-content-type-options'], onde).toBe('nosniff');
          }
    });

    test(`P133: os que existem mantêm tipo e cabeçalhos; as outras rotas abrem o app (${ambiente})`, async ({
      page,
      baseURL,
    }) => {
      const o = origem(baseURL);
      const html = await (await page.request.get(`${o}/`)).text();
      const doApp = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]!);
      expect(doApp.length).toBeGreaterThanOrEqual(2);
      for (const a of [...doApp, `${LEITOR}/pdf.min.mjs`, `${LEITOR}/pdf.worker.min.mjs`]) {
        const r = await page.request.get(`${o}${a}`);
        expect(r.status(), a).toBe(200);
        const h = r.headers();
        expect(h['content-type'], a).toMatch(a.endsWith('.css') ? /^text\/css/ : /^(text|application)\/javascript/);
        expect(h['cache-control'], a).toContain('no-cache');
        expect(h['content-security-policy'], a).toContain("default-src 'self'");
        expect(h['x-content-type-options'], a).toBe('nosniff');
        expect(h['referrer-policy'], a).toBe('no-referrer');
        expect(h['etag'], a).toBeTruthy();
        const cabeca = await page.request.head(`${o}${a}`);
        expect([cabeca.status(), cabeca.headers()['content-type']], `HEAD ${a}`).toEqual([200, h['content-type']]);
        const igual = await page.request.get(`${o}${a}`, { headers: { 'if-none-match': h['etag']! } });
        expect(igual.status(), `${a} com o próprio ETag`).toBe(304);
      }
      for (const rota of ['/', '/viagens/x', '/admin', '/admin/viagens/x', '/assetsx', '/qualquer/assets/x.js']) {
        const r = await page.request.get(`${o}${rota}`);
        expect(r.status(), rota).toBe(200);
        expect(r.headers()['content-type'], rota).toContain('text/html');
        expect(await r.text(), rota).toBe(html);
      }
    });

    test(`Esclarecimento 10: o leitor vai com as licenças e fora do arquivo principal (${ambiente})`, async ({
      page,
      baseURL,
    }) => {
      const o = origem(baseURL);
      const licenca = await page.request.get(`${o}${LEITOR}/LICENSE`);
      expect(licenca.status()).toBe(200);
      expect(await licenca.text()).toContain('Apache License');
      // Os mapas, as fontes e o leitor de JPEG 2000 têm licença própria.
      for (const l of [
        'cmaps/LICENSE',
        'standard_fonts/LICENSE_FOXIT',
        'standard_fonts/LICENSE_LIBERATION',
        'wasm/LICENSE_OPENJPEG',
      ]) {
        const r = await page.request.get(`${o}${LEITOR}/${l}`);
        expect(r.status(), l).toBe(200);
        expect((await r.text()).length, l).toBeGreaterThan(200);
      }
      const html = await (await page.request.get(`${o}/`)).text();
      expect(html).not.toContain('pdfjs');
      const principal = /src="(\/assets\/[^"]+\.js)"/.exec(html)![1]!;
      const codigo = await (await page.request.get(`${o}${principal}`)).text();
      // Nome que só o código do leitor tem.
      const marca = 'FlateDecode';
      expect(await (await page.request.get(`${o}${LEITOR}/pdf.worker.min.mjs`)).text(), 'controle').toContain(marca);
      expect(codigo).not.toContain(marca);
      expect(codigo.length).toBeLessThan(900_000);
    });
  });

test("C21 e PR 4b: a política de segurança só ganhou img-src 'self' blob: e connect-src para o OpenFreeMap", async ({
  page,
  baseURL,
}) => {
  for (const o of [baseURL!, ...(TEM_SERVIDOR_TESTE ? [ORIGEM_TESTE] : [])]) {
    const csp = (await page.request.get(`${o}/`)).headers()['content-security-policy']!;
    const partes = csp
      .split(';')
      .map((p) => p.trim())
      .sort();
    expect(partes, o).toEqual(
      [
        "default-src 'self'",
        "img-src 'self' blob:",
        // F16, PR 4b: os pedaços do mapa da capa, só dessa origem.
        "connect-src 'self' https://tiles.openfreemap.org",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].sort(),
    );
  }
});
