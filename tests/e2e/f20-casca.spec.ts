import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './helpers';

// F20, PR 1 (C1, C2 e C4): o service worker de verdade (public/sw.js) num servidor do próprio teste, com páginas e arquivos
// inventados em várias versões e a rede cortada ou presa nele, inclusive para os pedidos do service worker. Nos dois motores.
// O leitor de PDF e o app de verdade: f20-leitor.passkey.spec.ts.

/** `F20_SW`: outro sw.js, só para provar que estes testes acusam o defeito antigo (P667). */
const SW = readFileSync(process.env.F20_SW ?? path.join(import.meta.dirname, '../../public/sw.js'), 'utf8');

/** O que a rede faz com um pedido. `meio`: a conexão cai depois de metade do arquivo. */
type Rede = 'boa' | 'cai' | 'meio' | 'presa' | '404';

/** A página de uma versão: três arquivos só dela e um igual em todas. O app só aparece com os quatro. */
const html = (v: number) =>
  `<!doctype html><html lang="pt-BR" data-html="${v}"><head><meta charset="utf-8"><title>Casca</title>` +
  `<link rel="stylesheet" href="/assets/estilo-v${v}.css">` +
  `<script type="module" crossorigin src="/assets/app-v${v}.js"></script>` +
  `<script defer src="/assets/parte-v${v}.js"></script>` +
  `<script defer src="/assets/comum.js"></script></head><body><div id="root"></div></body></html>`;

function conteudo(caminho: string): { tipo: string; corpo: string } | undefined {
  const js = (corpo: string) => ({ tipo: 'text/javascript; charset=utf-8', corpo: `${corpo}\n//${'-'.repeat(2000)}` });
  const m = /^\/assets\/(app|parte|estilo)-v(\d+)\.(?:js|css)$/.exec(caminho);
  if (caminho === '/assets/comum.js') return js(`document.documentElement.dataset.comum = 'sim';`);
  if (m?.[1] === 'app') return js(`document.getElementById('root').textContent = 'app v${m[2]}';`);
  if (m?.[1] === 'parte') return js(`document.documentElement.dataset.parte = '${m[2]}';`);
  if (m) return { tipo: 'text/css; charset=utf-8', corpo: `:root { --estilo: ${m[2]}; }\n/*${'-'.repeat(2000)}*/` };
  return undefined;
}

async function servidor() {
  const s = {
    versao: 1,
    sw: SW,
    /** Regra da rede para cada caminho (`/` é toda navegação). */
    rede: (() => 'boa') as (caminho: string) => Rede,
    pedidos: [] as string[],
  };
  const presos: (() => void)[] = [];
  const srv = http.createServer((req, res) => {
    const caminho = new URL(req.url!, 'http://x').pathname;
    const navegacao = (req.headers.accept ?? '').includes('text/html') || caminho === '/';
    const versao = s.versao;
    const c =
      caminho === '/sw.js'
        ? { tipo: 'text/javascript; charset=utf-8', corpo: s.sw }
        : navegacao
          ? { tipo: 'text/html; charset=utf-8', corpo: html(versao) }
          : conteudo(caminho);
    s.pedidos.push(caminho);
    const enviar = (rede: Rede) => {
      const cab = (tamanho: number) => ({ 'cache-control': 'no-cache', 'content-length': tamanho });
      if (rede === 'cai') return void req.socket.destroy();
      if (rede === '404' || !c) return void res.writeHead(404, cab(0)).end();
      const corpo = Buffer.from(c.corpo);
      res.writeHead(200, { ...cab(corpo.length), 'content-type': c.tipo });
      if (rede !== 'meio') return void res.end(corpo);
      res.write(corpo.subarray(0, corpo.length / 2), () => setTimeout(() => req.socket.destroy(), 50));
    };
    const rede = s.rede(caminho);
    if (rede === 'presa') presos.push(() => enviar('boa'));
    else enviar(rede);
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return {
    s,
    url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`,
    /** Responde, com a versão da hora do pedido, tudo o que estava preso. */
    soltar: () => presos.splice(0).forEach((f) => f()),
    fechar: async () => {
      srv.closeAllConnections();
      await new Promise((ok) => srv.close(ok));
    },
  };
}
type Servidor = Awaited<ReturnType<typeof servidor>>;

async function comServidor(f: (i: Servidor) => Promise<void>): Promise<void> {
  const i = await servidor();
  try {
    await f(i);
  } finally {
    await i.fechar();
  }
}

/** A versão de cada peça da página aberta. `app` vazio é a tela em branco. */
const pecas = (page: Page) =>
  page.evaluate(() => {
    const e = document.documentElement;
    return {
      html: e.dataset.html ?? '',
      app: document.getElementById('root')?.textContent ?? '',
      parte: e.dataset.parte ?? '',
      comum: e.dataset.comum ?? '',
      estilo: getComputedStyle(e).getPropertyValue('--estilo').trim(),
    };
  });
const inteira = (v: number) => ({ html: `${v}`, app: `app v${v}`, parte: `${v}`, comum: 'sim', estilo: `${v}` });

/** Abre a versão 1, com o service worker no comando e tudo guardado. */
async function instalar(page: Page, i: Servidor): Promise<void> {
  await page.goto(i.url);
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise((ok) => navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }));
  });
  await page.goto(i.url);
  await expect.poll(() => pecas(page)).toEqual(inteira(1));
  await assentar(page, i);
}
/** Espera meio segundo sem pedido novo no servidor: o service worker guarda depois de responder. */
async function assentar(page: Page, i: Servidor): Promise<void> {
  let antes = -1;
  while (antes !== i.s.pedidos.length) {
    antes = i.s.pedidos.length;
    await page.waitForTimeout(500);
  }
}
/** Navega sem exigir que a página carregue: com a rede caindo, o que vale é o que aparece depois. */
const navegar = (page: Page, i: Servidor) => page.goto(i.url, { waitUntil: 'commit' }).catch(() => undefined);

/** Sem internet (toda conexão cai), abre do zero duas vezes e confere a versão inteira. */
async function abreSemInternet(page: Page, i: Servidor, v: number): Promise<void> {
  i.s.rede = () => 'cai';
  for (const vez of ['primeira', 'segunda']) {
    await page.goto('about:blank');
    await navegar(page, i);
    await expect.poll(() => pecas(page), `${vez} abertura sem internet`).toEqual(inteira(v));
  }
}

test.describe('C1: versão nova com a rede caindo', () => {
  const asset = (c: string) => c.startsWith('/assets/');
  const casos: [string, (c: string) => Rede][] = [
    ['logo depois do HTML', (c) => (asset(c) ? 'cai' : 'boa')],
    ['no meio dos arquivos: o app chega, o resto não', (c) => (asset(c) && !c.includes('app-') ? 'cai' : 'boa')],
    ['no meio dos arquivos: só o último citado não chega', (c) => (c.includes('parte-') ? 'cai' : 'boa')],
    ['no meio de um arquivo', (c) => (c.includes('app-') ? 'meio' : 'boa')],
    ['e um arquivo que ainda não está no servidor (404)', (c) => (c.includes('estilo-') ? '404' : 'boa')],
  ];
  for (const [nome, rede] of casos)
    test(`C1: a rede cai ${nome} → sem internet, abre a versão anterior inteira; com a rede boa, abre a nova`, async ({
      page,
    }) => {
      await comServidor(async (i) => {
        await instalar(page, i);
        i.s.versao = 2;
        i.s.rede = rede;
        i.s.pedidos.length = 0;
        await navegar(page, i);
        await expect
          .poll(() => i.s.pedidos.filter((p) => p.includes('-v2')), 'premissa: a nova chegou')
          .not.toEqual([]);
        await assentar(page, i);
        await abreSemInternet(page, i, 1);

        i.s.rede = () => 'boa';
        await page.goto(i.url);
        await expect.poll(() => pecas(page), 'com a rede boa').toEqual(inteira(2));
        await assentar(page, i);
        await abreSemInternet(page, i, 2);
      });
    });

  for (const [nome, segundaCai] of [
    ['a primeira termina por último', false],
    ['os arquivos da segunda caem', true],
  ] as const)
    test(`C1: duas navegações ao mesmo tempo, com versões diferentes (${nome}) → sem internet, a tela guardada é de uma versão só`, async ({
      page,
      context,
    }) => {
      await comServidor(async (i) => {
        await instalar(page, i);
        const outra = await context.newPage();
        // A primeira recebe o HTML da versão 2, e os arquivos dela ficam presos.
        i.s.versao = 2;
        i.s.rede = (c) => (c.includes('-v2') ? 'presa' : 'boa');
        const primeira = navegar(page, i);
        await expect.poll(() => i.s.pedidos.some((p) => p.includes('-v2')), 'premissa: a 2 a caminho').toBe(true);
        // A segunda recebe a versão 3.
        i.s.versao = 3;
        i.s.rede = (c) => (c.includes('-v2') ? 'presa' : segundaCai && c.includes('-v3') ? 'cai' : 'boa');
        await navegar(outra, i);
        await expect.poll(() => i.s.pedidos.some((p) => p.includes('-v3')), 'premissa: a 3 a caminho').toBe(true);
        await assentar(page, i);
        i.s.rede = (c) => (segundaCai && c.includes('-v3') ? 'cai' : 'boa');
        i.soltar();
        await primeira;
        await assentar(page, i);

        i.s.rede = () => 'cai';
        await outra.close();
        for (const vez of ['primeira', 'segunda']) {
          await page.goto('about:blank');
          await navegar(page, i);
          await expect
            .poll(async () => (await pecas(page)).app, `${vez} abertura: não está em branco`)
            .toMatch(/^app v/);
          const v = Number((await pecas(page)).html);
          await expect.poll(() => pecas(page), `${vez} abertura: tudo da versão ${v}`).toEqual(inteira(v));
        }
      });
    });
});

const lentas: [string, number, (c: string) => Rede][] = [
  ['e nunca responde, sem versão nova', 1, () => 'presa'],
  ['e nunca responde, com versão nova no servidor', 2, () => 'presa'],
  ['e para de responder depois do HTML novo', 2, (c) => (c.includes('-v2') ? 'presa' : 'boa')],
];
for (const [nome, versao, rede] of lentas)
  test(`C2: a rede aceita a conexão ${nome} → a tela guardada aparece em até 4 s`, async ({ page }) => {
    await comServidor(async (i) => {
      await instalar(page, i);
      await page.goto('about:blank');
      i.s.versao = versao;
      i.s.rede = rede;
      i.s.pedidos.length = 0;
      const inicio = Date.now();
      await navegar(page, i);
      await page.waitForFunction(() => document.getElementById('root')?.textContent === 'app v1', null, {
        polling: 50,
      });
      const ms = Date.now() - inicio;
      test.info().annotations.push({ type: 'C2', description: `${ms} ms` });
      expect(i.s.pedidos, 'premissa: o pedido chegou ao servidor').toContain('/');
      expect(ms).toBeLessThanOrEqual(4000);
      await expect.poll(() => pecas(page)).toEqual(inteira(1));
    });
  });

test('C4: a ativação de um service worker novo mantém os caches bispim-leitor-*', async ({ page }) => {
  await comServidor(async (i) => {
    await instalar(page, i);
    await page.evaluate(async () => {
      for (const v of ['1.0.0', '2.0.0'])
        await (await caches.open(`bispim-leitor-${v}`)).put(`/assets/pdfjs-${v}/a.mjs`, new Response(`leitor ${v}`));
    });
    i.s.sw = `${SW}\n// outra publicação\n`;
    const trocou = await page.evaluate(async () => {
      const r = (await navigator.serviceWorker.getRegistration())!;
      const velho = r.active;
      await r.update();
      const fim = Date.now() + 10_000;
      while (Date.now() < fim && (r.active === velho || r.active?.state !== 'activated'))
        await new Promise((ok) => setTimeout(ok, 50));
      return r.active !== velho && r.active?.state === 'activated';
    });
    expect(trocou, 'premissa: o novo foi ativado').toBe(true);
    const leitores = await page.evaluate(async () => {
      const saida: Record<string, string | undefined> = {};
      for (const n of (await caches.keys()).filter((n) => n.startsWith('bispim-leitor-'))) {
        const v = n.replace('bispim-leitor-', '');
        saida[n] = await (await (await caches.open(n)).match(`/assets/pdfjs-${v}/a.mjs`))?.text();
      }
      return saida;
    });
    expect(leitores).toEqual({ 'bispim-leitor-1.0.0': 'leitor 1.0.0', 'bispim-leitor-2.0.0': 'leitor 2.0.0' });
    await abreSemInternet(page, i, 1);
  });
});
