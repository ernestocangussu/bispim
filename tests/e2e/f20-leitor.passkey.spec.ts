import { readdirSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { api, criarViagem, pessoaNova, type Gente } from './f14-convite-apoio';
import { detalhe, pagina, paginaDesenhada, pareceCom, pdf } from './f16-anexos-apoio';
import { linkDoLugar } from './f03-tela-apoio';
import { expect, TEM_BANCO, test } from './helpers';

// F20, PR 1 (C3 e C5), no app de verdade: o leitor de PDF fica guardado sozinho, e a falha dele não aparece. A conta é criada
// no servidor dos testes, e o app é aberto por um intermediário que corta ou prende só os arquivos do leitor, também os
// pedidos pelo service worker. Falhas, versões e falta de espaço, sem tela: tests/unit/f20-leitor-guardado.test.ts.
// Só no Chromium, o único perfil com passkey virtual.

test.skip(!TEM_BANCO, 'precisa do banco local dos testes');
test.describe.configure({ timeout: 90_000 });

const LEITOR = /^\/assets\/pdfjs-[^/]+\//;
/** Os arquivos do leitor no build que o servidor dos testes entrega. */
function arquivosDoLeitor(): string[] {
  const raiz = path.join(import.meta.dirname, '../../dist/client');
  return readdirSync(path.join(raiz, 'assets'), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => `/${path.relative(raiz, path.join(f.parentPath, f.name))}`)
    .filter((f) => LEITOR.test(f))
    .sort();
}

type Rede = 'boa' | 'cai' | 'presa' | '503';

/** Intermediário até o servidor dos testes, em `localhost`: o cookie da conta vale em qualquer porta. */
async function intermediario(destino: string) {
  const s = {
    /** Regra da rede para o enésimo pedido de arquivo do leitor. */
    leitor: (() => 'boa') as (n: number) => Rede,
    pedidos: [] as string[],
  };
  const servidor = http.createServer((req, res) => {
    const u = new URL(req.url!, destino);
    if (LEITOR.test(u.pathname)) {
      s.pedidos.push(u.pathname);
      const rede = s.leitor(s.pedidos.length);
      if (rede === 'presa') return;
      if (rede === 'cai') return void req.socket.destroy();
      if (rede === '503') return void res.writeHead(503).end();
    }
    const ida = http.request(u, { method: req.method, headers: { ...req.headers, host: u.host } }, (volta) => {
      res.writeHead(volta.statusCode!, volta.headers);
      volta.pipe(res);
    });
    ida.on('error', () => res.destroy());
    req.pipe(ida);
  });
  // Sem endereço: atende IPv4 e IPv6, e nenhum outro programa responde por `localhost` nesta porta (P588).
  await new Promise<void>((ok) => servidor.listen(0, ok));
  return {
    s,
    origem: `http://localhost:${(servidor.address() as AddressInfo).port}`,
    fechar: async () => {
      servidor.closeAllConnections();
      await new Promise((ok) => servidor.close(ok));
    },
  };
}
type Intermediario = Awaited<ReturnType<typeof intermediario>>;

async function comIntermediario(baseURL: string, f: (i: Intermediario) => Promise<void>): Promise<void> {
  const i = await intermediario(baseURL);
  try {
    await f(i);
  } finally {
    await i.fechar();
  }
}

/** O que está guardado nos caches do leitor. */
const leitorGuardado = (page: Page) =>
  page.evaluate(async () => {
    const saida: string[] = [];
    for (const nome of (await caches.keys()).filter((n) => n.startsWith('bispim-leitor-')))
      for (const p of await (await caches.open(nome)).keys()) saida.push(new URL(p.url).pathname);
    return saida.sort();
  });
const leitorInteiro = (page: Page, arquivos: string[]) =>
  expect.poll(() => leitorGuardado(page), { message: 'o leitor inteiro guardado', timeout: 30_000 }).toEqual(arquivos);

/** Erros não tratados, avisos do navegador e a mensagem de erro do app. */
function vigiarErros(page: Page): { conferir: () => Promise<void> } {
  const erros: string[] = [];
  page.on('pageerror', (e) => erros.push(`pageerror: ${e.message}`));
  page.on('dialog', (d) => {
    erros.push(`dialog: ${d.message()}`);
    void d.dismiss();
  });
  return {
    conferir: async () => {
      expect(erros).toEqual([]);
      await expect(page.getByTestId('erro')).toHaveCount(0);
      await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
    },
  };
}

/** Ana com uma reserva e um PDF, criados antes de o app abrir pelo intermediário. */
async function comPdf(browser: Browser): Promise<Gente & { viagem: string; reserva: string; anexo: string }> {
  const ana = await pessoaNova(browser, 'Ana');
  const viagem = await criarViagem(ana.page, 'Praia', { dataInicio: '2027-01-10', dataFim: '2027-01-20' });
  const r = await api(ana.page, 'POST', `/api/viagens/${viagem}/reservas`, {
    tipo: 'atracao',
    titulo: 'Museu',
    inicio: { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' },
    mapsLink: linkDoLugar('Museu', 12.3456, -45.6789),
  });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const reserva = r.json.id as string;
  const anexo = await ana.page.evaluate(
    async ([caminho, conta, bytes]) => {
      const r = await fetch(caminho, {
        method: 'POST',
        headers: { 'content-type': 'application/pdf', 'X-Conta': conta },
        body: new Uint8Array(bytes),
      });
      if (r.status !== 201) throw new Error(`${r.status} ${await r.text()}`);
      return ((await r.json()) as { id: string }).id;
    },
    [
      `/api/viagens/${viagem}/reservas/${reserva}/anexos?nome=bilhete.pdf`,
      ana.id,
      [...pdf({ paginas: 2, jp2: true })],
    ] as const,
  );
  return { ...ana, viagem, reserva, anexo };
}

test('C3: sem nunca ter aberto um PDF, o leitor fica guardado só de usar o app; depois, com os arquivos dele fora do ar, o PDF abre', async ({
  browser,
  baseURL,
}) => {
  const arquivos = arquivosDoLeitor();
  expect(arquivos.length, 'premissa: o leitor do build').toBeGreaterThan(100);
  const ana = await comPdf(browser);
  const { page } = ana;
  await comIntermediario(baseURL!, async (i) => {
    await page.goto(`${i.origem}/viagens/${ana.viagem}/reservas`);
    await expect(page.getByTestId(`abrir-reserva-${ana.reserva}`)).toBeVisible();
    await leitorInteiro(page, arquivos);

    i.s.leitor = () => 'cai';
    await page.reload();
    const de = i.s.pedidos.length;
    // Controle: o corte vale por fora e por dentro do service worker.
    await expect(page.request.get(i.origem + arquivos[0]!), 'controle: por fora').rejects.toThrow();
    const inexistente = arquivos[0]!.replace(/[^/]+$/, 'nao-existe.mjs');
    const porDentro = await page.evaluate(async (u) => {
      const controlada = !!navigator.serviceWorker.controller;
      return {
        controlada,
        chegou: await fetch(u)
          .then((r) => r.ok)
          .catch(() => false),
      };
    }, inexistente);
    expect(porDentro, 'controle: pelo service worker').toEqual({ controlada: true, chegou: false });
    expect(i.s.pedidos.slice(de), 'controle: o pedido chegou ao corte').toContain(inexistente);

    await page.getByTestId(`abrir-reserva-${ana.reserva}`).click();
    await expect(detalhe(page)).toBeVisible();
    await page.getByTestId(`abrir-anexo-${ana.anexo}`).click();
    // Letra não embutida (fontes do leitor) e, no pé, imagem JPEG 2000 (o decodificador dele).
    const d = await paginaDesenhada(page, 1);
    pareceCom(d.pe, [220, 30, 30], 'imagem JPEG 2000');
    await pagina(page, 2).scrollIntoViewIfNeeded();
    await paginaDesenhada(page, 2);
  });
  await ana.ctx.close();
});

for (const [nome, rede] of [
  ['preso', 'presa'],
  ['caindo', 'cai'],
  ['com erro 503', '503'],
] as const)
  test(`C5/C3: com o leitor ${nome} depois dos primeiros arquivos, a primeira tela aparece, sem erro; o próximo uso completa`, async ({
    browser,
    baseURL,
  }) => {
    const arquivos = arquivosDoLeitor();
    const ana = await pessoaNova(browser, 'Ana');
    const page = await ana.ctx.newPage();
    const erros = vigiarErros(page);
    await comIntermediario(baseURL!, async (i) => {
      i.s.leitor = (n) => (n > 20 ? rede : 'boa');
      await page.goto(i.origem);
      await expect(page.getByTestId('sem-viagens')).toBeVisible();
      await expect
        .poll(() => i.s.pedidos.length, { message: 'premissa: o leitor foi pedido e falhou', timeout: 20_000 })
        .toBeGreaterThan(20);
      await page.waitForTimeout(1000);
      await erros.conferir();
      await expect(page.getByTestId('sem-viagens')).toBeVisible();
      expect((await leitorGuardado(page)).length, 'o leitor não está inteiro').toBeLessThan(arquivos.length);

      // Abrir de novo com o leitor ainda fora: a tela não espera por ele.
      await page.reload();
      await expect(page.getByTestId('sem-viagens')).toBeVisible();
      await erros.conferir();

      i.s.leitor = () => 'boa';
      await page.reload();
      await expect(page.getByTestId('sem-viagens')).toBeVisible();
      await leitorInteiro(page, arquivos);
      await erros.conferir();
    });
    await ana.ctx.close();
  });

for (const [nome, rede] of [
  ['caindo', 'cai'],
  ['preso', 'presa'],
] as const)
  test(`C3: com o leitor ${nome} no meio, voltar ao app sem recarregar completa o que falta`, async ({
    browser,
    baseURL,
  }) => {
    const arquivos = arquivosDoLeitor();
    const ana = await pessoaNova(browser, 'Ana');
    const page = await ana.ctx.newPage();
    await comIntermediario(baseURL!, async (i) => {
      i.s.leitor = (n) => (n > 20 ? rede : 'boa');
      await page.goto(i.origem);
      await expect(page.getByTestId('sem-viagens')).toBeVisible();
      await expect.poll(() => i.s.pedidos.length, { timeout: 20_000 }).toBeGreaterThan(20);
      await page.waitForTimeout(1000);
      expect((await leitorGuardado(page)).length, 'premissa: incompleto').toBeLessThan(arquivos.length);
      i.s.leitor = () => 'boa';
      // Uma volta só, com a rede já boa; no caso preso, o download ainda está esperando a resposta que não vem. Ninguém volta
      // de novo nem recarrega: o app é que precisa tentar outra vez. O Playwright não esconde a página, por isso o evento.
      for (const estado of ['hidden', 'visible'])
        await page.evaluate((estado) => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => estado === 'hidden' });
          document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
        }, estado);
      // A tentativa presa desiste em uns 20 s; o resto é folga.
      await expect
        .poll(async () => (await leitorGuardado(page)).length, {
          message: 'arquivos guardados depois de uma volta ao app',
          timeout: 45_000,
        })
        .toBe(arquivos.length);
      expect(await leitorGuardado(page)).toEqual(arquivos);
    });
    await ana.ctx.close();
  });

test('C5: a primeira tela vem antes de qualquer pedido do leitor', async ({ browser, baseURL }) => {
  const ana = await pessoaNova(browser, 'Ana');
  const page = await ana.ctx.newPage();
  await comIntermediario(baseURL!, async (i) => {
    await page.goto(i.origem);
    await expect(page.getByTestId('sem-viagens')).toBeVisible();
    expect(i.s.pedidos).toEqual([]);
    await expect
      .poll(() => i.s.pedidos.length, { message: 'controle: depois ele vem', timeout: 20_000 })
      .toBeGreaterThan(0);
  });
  await ana.ctx.close();
});

test('Interface: sem conta aberta e no computador (/admin), o leitor não é baixado', async ({ browser, baseURL }) => {
  const ana = await pessoaNova(browser, 'Ana');
  const comConta = await ana.ctx.newPage();
  const ctx = await browser.newContext();
  const semConta = await ctx.newPage();
  await comIntermediario(baseURL!, async (i) => {
    await semConta.goto(i.origem);
    await expect(semConta.getByTestId('entrar')).toBeVisible();
    await comConta.goto(`${i.origem}/admin`);
    await expect(comConta.getByTestId('nova-viagem').or(comConta.getByTestId('trocar-viagem')).first()).toBeVisible();
    // O download começa uns 3 s depois da primeira tela.
    await comConta.waitForTimeout(6000);
    expect(i.s.pedidos).toEqual([]);
    expect(await leitorGuardado(semConta)).toEqual([]);
    expect(await leitorGuardado(comConta)).toEqual([]);
    // Controle: a mesma conta, no iPhone.
    await comConta.goto(i.origem);
    await expect.poll(() => i.s.pedidos.length, { timeout: 20_000 }).toBeGreaterThan(0);
  });
  await ctx.close();
  await ana.ctx.close();
});
