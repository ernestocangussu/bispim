import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { APIResponse, Page } from '@playwright/test';
import { expect, test } from './helpers';

// F16, P121 (C40): uma publicação não pode deixar o app em branco. Para um arquivo que já não existe, o servidor responde
// a tela inicial (HTML, 200); o navegador não pode guardar essa resposta, nem o service worker aproveitá-la se já estiver
// guardada. Só no Chromium, com o service worker de verdade. Sem `page.route`, que desliga o cache do navegador.

const IMUTAVEL = 'public, max-age=31536000, immutable';

/** `no-cache`: o navegador pode guardar, mas confere com o servidor antes de usar. */
function confereSempre(cabecalho: string | undefined, onde: string): void {
  const partes = (cabecalho ?? '').split(',').map((p) => p.trim().toLowerCase());
  expect(partes, onde).toContain('no-cache');
  expect(partes, onde).not.toContain('immutable');
  for (const p of partes) {
    const idade = /^(?:s-)?max-?age=(\d+)$/.exec(p);
    if (idade) expect(Number(idade[1]), `${onde}: ${p}`).toBe(0);
  }
}
function seguro(r: APIResponse, onde: string): void {
  const h = r.headers();
  for (const d of ["default-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"])
    expect(h['content-security-policy'], onde).toContain(d);
  expect(h['referrer-policy'], onde).toBe('no-referrer');
  expect(h['x-content-type-options'], onde).toBe('nosniff');
}

test('P121: /assets/* vai com no-cache e com os cabeçalhos de segurança, inclusive para arquivo que não existe', async ({
  page,
}) => {
  const html = await (await page.request.get('/')).text();
  const arquivos = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]!);
  expect(arquivos.length).toBeGreaterThanOrEqual(2);
  for (const a of arquivos) {
    const r = await page.request.get(a);
    expect(r.status(), a).toBe(200);
    expect(r.headers()['content-type'], a).not.toContain('html');
    confereSempre(r.headers()['cache-control'], a);
    seguro(r, a);
  }
  for (const a of ['/assets/index-VersaoAntiga.js', '/assets/index-VersaoAntiga.css', '/assets/pasta/x.woff2']) {
    const r = await page.request.get(a);
    confereSempre(r.headers()['cache-control'], a);
    seguro(r, a);
  }
});

test('P121: controle: a conferência acusa o cabeçalho antigo, a falta dele e uma validade maior que zero', () => {
  for (const c of [IMUTAVEL, undefined, 'public, max-age=0, must-revalidate', 'no-cache, max-age=60'])
    expect(() => confereSempre(c, 'controle'), String(c)).toThrow();
});

/**
 * Intermediário entre o navegador e o servidor de verdade. Com `ruim`, responde a todo /assets/ como no meio de uma
 * publicação: HTML, status 200 e validade longa. `desligar` derruba o servidor.
 */
async function intermediario(destino: string) {
  const s = { ruim: false, pedidos: [] as string[] };
  const servidor = http.createServer((req, res) => {
    const caminho = req.url!;
    s.pedidos.push(caminho);
    if (s.ruim && caminho.startsWith('/assets/')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': IMUTAVEL });
      return res.end('<!doctype html><title>Bispim</title>');
    }
    const u = new URL(caminho, destino);
    const ida = http.request(u, { method: req.method, headers: { ...req.headers, host: u.host } }, (volta) => {
      res.writeHead(volta.statusCode!, volta.headers);
      volta.pipe(res);
    });
    ida.on('error', () => res.destroy());
    req.pipe(ida);
  });
  await new Promise<void>((ok) => servidor.listen(0, 'localhost', ok));
  const desligar = async () => {
    servidor.closeAllConnections();
    await new Promise((ok) => servidor.close(ok));
  };
  return { s, desligar, origem: `http://localhost:${(servidor.address() as AddressInfo).port}` };
}
const entrada = (page: Page) => expect(page.getByTestId('entrar')).toBeVisible();
/** Tipo com que o navegador entrega o arquivo, por fora do service worker (usa o cache normal do navegador). */
const tipoNoCache = (page: Page, arquivo: string) =>
  page.evaluate(async (a) => (await fetch(a)).headers.get('content-type') ?? '', arquivo);
const instalado = (page: Page) =>
  page.evaluate(async () => {
    const r = await navigator.serviceWorker.register('/sw.js');
    const sw = r.installing ?? r.waiting ?? r.active;
    if (!sw) return 'nenhum';
    if (sw.state !== 'activated')
      await new Promise<void>((ok) =>
        sw.addEventListener('statechange', () => {
          if (['activated', 'redundant'].includes(sw.state)) ok();
        }),
      );
    return sw.state;
  });

test('P121: com uma resposta ruim de /assets/ já guardada no navegador, o service worker instala com os arquivos certos, e o app abre sem rede', async ({
  page,
  baseURL,
}) => {
  const i = await intermediario(baseURL!);
  try {
    const html = await (await page.request.get('/')).text();
    const arquivos = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]!);

    // No meio da publicação: o app abre em branco, e o navegador guarda HTML no lugar dos arquivos.
    i.s.ruim = true;
    await page.goto(`${i.origem}/`);
    for (const a of arquivos) expect(await tipoNoCache(page, a), a).toContain('html');
    await expect(page.getByTestId('entrar')).toHaveCount(0);

    // A publicação acaba. Controle: o navegador ainda entrega a resposta ruim, sem perguntar ao servidor.
    i.s.ruim = false;
    i.s.pedidos.length = 0;
    for (const a of arquivos) expect(await tipoNoCache(page, a), `controle: ${a}`).toContain('html');
    expect(
      i.s.pedidos.filter((p) => p.startsWith('/assets/')),
      'controle: nada foi pedido ao servidor',
    ).toEqual([]);

    expect(await instalado(page), 'a instalação do service worker').toBe('activated');
    expect(i.s.pedidos).toEqual(expect.arrayContaining(arquivos));
    const guardados = await page.evaluate(async (arquivos) => {
      const tipos: Record<string, string | null> = {};
      for (const a of arquivos) tipos[a] = (await caches.match(a))?.headers.get('content-type') ?? null;
      return tipos;
    }, arquivos);
    for (const a of arquivos) {
      expect(guardados[a], `${a} não foi guardado`).not.toBeNull();
      expect(guardados[a], a).not.toContain('html');
    }
    await page.goto(`${i.origem}/`);
    await entrada(page);

    // Sem rede de verdade: o servidor não existe mais.
    await i.desligar();
    await expect(page.request.get(`${i.origem}/`)).rejects.toThrow();
    await page.goto(`${i.origem}/`);
    await entrada(page);
    await page.reload();
    await entrada(page);
  } finally {
    await i.desligar().catch(() => undefined);
  }
});

test('P121: aberto uma vez com a rede boa, o app se instala sozinho e abre sem rede', async ({ page, baseURL }) => {
  const i = await intermediario(baseURL!);
  try {
    await page.goto(`${i.origem}/`);
    await entrada(page);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await i.desligar();
    await page.goto(`${i.origem}/`);
    await entrada(page);
  } finally {
    await i.desligar().catch(() => undefined);
  }
});

test('P121: controle: sem o service worker, o app não abre sem rede', async ({ page, baseURL }) => {
  const i = await intermediario(baseURL!);
  await page.goto(`${i.origem}/`);
  await entrada(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  });
  await i.desligar();
  await expect(page.goto(`${i.origem}/`)).rejects.toThrow();
});
