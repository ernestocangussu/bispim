import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { APIResponse, Page } from '@playwright/test';
import { expect, test } from './helpers';

// F16, P121 e P154 (C40): uma publicação não pode deixar o app em branco. Se um pedido a /assets/ recebe HTML com status
// 200 (o que o servidor respondia até o P133 para um arquivo que já não existe), o navegador não pode guardar essa resposta,
// nem o service worker guardá-la ou aproveitá-la se já estiver guardada. Só no Chromium, com o service worker de verdade.
// Sem `page.route`, que desliga o cache do navegador.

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
 * publicação: HTML, status 200 e validade longa. `desligar` corta a rede: toda conexão cai sem resposta, até `fechar`.
 *
 * A porta continua ocupada depois de `desligar`, e o endereço é o número, não `localhost`: com a porta solta, `localhost` tenta
 * IPv6 e depois IPv4, e outro programa na mesma porta de um dos dois respondia no lugar do servidor desligado (P588).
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
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  const desligar = () => {
    servidor.on('connection', (c) => c.destroy());
    servidor.closeAllConnections();
  };
  const fechar = async () => {
    servidor.closeAllConnections();
    await new Promise((ok) => servidor.close(ok));
  };
  return { s, desligar, fechar, origem: `http://127.0.0.1:${(servidor.address() as AddressInfo).port}` };
}
const entrada = (page: Page) => expect(page.getByTestId('entrar')).toBeVisible();
/** Sem rede, o app abre e diz que não deu para conferir a conta, sem oferecer entrar (I14, L6). */
const abriuSemRede = async (page: Page) => {
  await expect(page.getByTestId('sessao-sem-resposta')).toBeVisible();
  await expect(page.getByTestId('entrar')).toHaveCount(0);
};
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

    // Sem rede de verdade: nenhuma conexão tem resposta.
    i.desligar();
    await expect(page.request.get(`${i.origem}/`)).rejects.toThrow();
    await page.goto(`${i.origem}/`);
    await abriuSemRede(page);
    await page.reload();
    await abriuSemRede(page);
  } finally {
    await i.fechar();
  }
});

test('P154/C40: com o service worker já ativo, HTML com status 200 no lugar de um arquivo novo de /assets/ não é guardado', async ({
  page,
  baseURL,
}) => {
  const i = await intermediario(baseURL!);
  try {
    await page.goto(`${i.origem}/`);
    await entrada(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller)
        await new Promise((ok) => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }));
    });
    const pedir = (arquivo: string) =>
      page.evaluate(async (a) => {
        const r = await fetch(a);
        return { status: r.status, tipo: r.headers.get('content-type') ?? '', corpo: (await r.text()).slice(0, 15) };
      }, arquivo);
    const guardado = (arquivo: string) =>
      page.evaluate(async (a) => (await caches.match(a))?.headers.get('content-type') ?? null, arquivo);

    const novo = '/assets/index-VersaoNova.js';
    i.s.ruim = true;
    const r = await pedir(novo);
    expect(r, 'premissa: chegou HTML com status 200').toEqual({
      status: 200,
      tipo: 'text/html; charset=utf-8',
      corpo: '<!doctype html>',
    });
    expect(i.s.pedidos).toContain(novo);

    // Controle: pelo mesmo caminho, um arquivo de verdade que ainda não estava guardado passa a estar.
    i.s.ruim = false;
    const bom = '/assets/pdfjs-6.5.438/pdf.min.mjs';
    expect(await guardado(bom)).toBeNull();
    expect((await pedir(bom)).status).toBe(200);
    await expect.poll(() => guardado(bom), 'controle: o service worker guarda o que chega').toContain('javascript');
    await page.waitForTimeout(300);
    expect(await guardado(novo), 'o HTML não foi guardado').toBeNull();
  } finally {
    await i.fechar();
  }
});

test('P121: aberto uma vez com a rede boa, o app se instala sozinho e abre sem rede', async ({ page, baseURL }) => {
  const i = await intermediario(baseURL!);
  try {
    await page.goto(`${i.origem}/`);
    await entrada(page);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    i.desligar();
    await page.goto(`${i.origem}/`);
    await abriuSemRede(page);
  } finally {
    await i.fechar();
  }
});

test('P121: controle: sem o service worker, o app não abre sem rede', async ({ page, baseURL }) => {
  const i = await intermediario(baseURL!);
  try {
    await page.goto(`${i.origem}/`);
    await entrada(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    });
    i.desligar();
    await expect(page.goto(`${i.origem}/`)).rejects.toThrow();
  } finally {
    await i.fechar();
  }
});
