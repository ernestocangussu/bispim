import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { abrirReserva } from './f16-navegar';
import { autenticadorVirtual, contextoNovo, criarConta, expect, nomeUnico, sql, TEM_BANCO, test } from './helpers';

// F03, de ponta a ponta contra o servidor de verdade (wrangler dev, D1 e KV locais), no Chromium com passkey virtual:
// reserva criada pela tela, anexo enviado pela tela (XMLHttpRequest de verdade, corpo em fluxo até o KV), baixado
// pela tela por duas pessoas e apagado. O XHR simulado dos testes com a API simulada (f03-tela.spec.ts) não cobre este caminho.

test.skip(!TEM_BANCO, 'precisa do banco local dos testes (convites do reservatório e leitura do D1)');

interface Pessoa {
  nome: string;
  ctx: BrowserContext;
  page: Page;
  id: string;
}

async function api(page: Page, metodo: string, caminho: string, corpo?: unknown) {
  return page.evaluate(
    async ([metodo, caminho, corpo]) => {
      const headers: Record<string, string> = corpo === undefined ? {} : { 'content-type': 'application/json' };
      const eu = await fetch('/api/me', { credentials: 'include' });
      if (eu.ok) headers['X-Conta'] = ((await eu.json()) as { id: string }).id;
      const r = await fetch(caminho as string, {
        method: metodo as string,
        credentials: 'include',
        headers,
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
      const t = await r.text();
      return { status: r.status, json: (t ? JSON.parse(t) : {}) as Record<string, unknown> & { id?: string } };
    },
    [metodo, caminho, corpo] as const,
  );
}

async function pessoaNova(browser: Browser, base: string): Promise<Pessoa> {
  const { ctx, page } = await contextoNovo(browser);
  await autenticadorVirtual(page);
  await page.goto('/');
  const nome = nomeUnico(base);
  await criarConta(page, nome);
  const id = (await api(page, 'GET', '/api/me')).json.id as string;
  return { nome, ctx, page, id };
}

async function criarViagemPelaTela(page: Page, nome: string): Promise<string> {
  await page.goto('/admin/nova');
  await page.getByTestId('campo-nome-viagem').fill(nome);
  await page.getByTestId('campo-inicio').fill('2027-01-10');
  await page.getByTestId('campo-fim').fill('2027-01-20');
  await page.getByTestId('salvar-viagem').click();
  await expect(page.getByTestId('titulo-viagem')).toHaveText(nome);
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

async function entrarNaViagem(dono: Page, viagem: string, quem: Page): Promise<void> {
  const r = await api(dono, 'POST', `/api/viagens/${viagem}/convites`);
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const token = new URL(r.json.link as string).searchParams.get('convite')!;
  const a = await api(quem, 'POST', '/api/convites/aceitar', { token });
  expect(a.status, JSON.stringify(a.json)).toBe(200);
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

interface Lista {
  id: string;
  titulo: string;
  anexos: { id: string; nome: string; tipo: string; tamanho: number }[];
}
async function reservas(page: Page, viagem: string): Promise<Lista[]> {
  const r = await api(page, 'GET', `/api/viagens/${viagem}/reservas`);
  expect(r.status).toBe(200);
  return r.json as unknown as Lista[];
}

async function criarReservaPelaTela(page: Page, viagem: string, titulo: string): Promise<string> {
  await page.goto(`/admin/viagens/${viagem}/reservas`);
  await page.getByTestId('nova-reserva').click();
  await page.getByTestId('campo-tipo').selectOption('voo');
  await page.getByTestId('campo-titulo').fill(titulo);
  await page.getByTestId('campo-inicio-data').fill('2027-01-14');
  await page.getByTestId('campo-inicio-hora').fill('22:00');
  await page.getByTestId('campo-inicio-fuso').selectOption('America/Sao_Paulo');
  await page.getByTestId('campo-fim-data').fill('2027-01-15');
  await page.getByTestId('campo-fim-hora').fill('11:00');
  await page.getByTestId('campo-fim-fuso').selectOption('Europe/Lisbon');
  await page.getByTestId('salvar-reserva').click();
  await expect(page.getByTestId('form-reserva')).toHaveCount(0);
  const item = (await reservas(page, viagem)).find((x) => x.titulo === titulo);
  expect(item, 'reserva criada no servidor').toBeTruthy();
  await expect(page.getByTestId(`horario-${item!.id}`)).toHaveText('22:00 BRT → 11:00 WET +1');
  return item!.id;
}

test.describe('F03 de ponta a ponta: anexo pela tela contra o servidor de verdade', () => {
  test.describe.configure({ timeout: 120_000 });

  test('C17/C8/B3: escolher arquivo (2 MiB) → D1 e download por duas pessoas com bytes e nome idênticos; apagar', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const bia = await pessoaNova(browser, 'Bia');
    const viagem = await criarViagemPelaTela(ana.page, 'Lisboa F03');
    await entrarNaViagem(ana.page, viagem, bia.page);
    const reserva = await criarReservaPelaTela(ana.page, viagem, 'Voo GRU-LIS');

    const nome = 'Cartão de embarque 🛫 São Paulo (ida).pdf';
    const conteudo = randomBytes(2 * 1024 * 1024);
    await abrirReserva(ana.page, reserva);
    await ana.page
      .getByTestId(`anexar-${reserva}`)
      .setInputFiles({ name: nome, mimeType: 'application/pdf', buffer: conteudo });
    await expect
      .poll(async () => (await reservas(ana.page, viagem)).find((r) => r.id === reserva)!.anexos.length, {
        timeout: 30_000,
      })
      .toBe(1);
    const anexo = (await reservas(ana.page, viagem)).find((r) => r.id === reserva)!.anexos[0]!;
    expect(anexo).toMatchObject({ nome, tipo: 'pdf', tamanho: conteudo.length });
    await expect(ana.page.getByTestId(`anexo-${anexo.id}`)).toContainText(nome);
    await expect(ana.page.getByTestId('erro')).toHaveCount(0);

    // D1: uma linha, com o tamanho recebido de fato; a chave do KV não sai na API.
    const linhas = await sql<{ nome: string; tipo: string; tamanho: number; chave: string }>(
      `SELECT nome, tipo, tamanho, chave FROM anexo WHERE reserva_id = '${reserva}'`,
    );
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ nome, tipo: 'pdf', tamanho: conteudo.length });
    expect(JSON.stringify(await reservas(bia.page, viagem))).not.toContain(linhas[0]!.chave);

    // Download pela tela: quem enviou e outro membro.
    for (const p of [ana, bia]) {
      await p.page.goto(`/admin/viagens/${viagem}/reservas`);
      await abrirReserva(p.page, reserva);
      const [d] = await Promise.all([
        p.page.waitForEvent('download'),
        p.page.getByTestId(`baixar-${anexo.id}`).click(),
      ]);
      expect(d.suggestedFilename(), p.nome).toBe(nome);
      expect(sha(readFileSync((await d.path())!)), p.nome).toBe(sha(conteudo));
    }
    // A Bia não é autora nem criadora: não vê os botões de edição.
    for (const id of [
      `editar-reserva-${reserva}`,
      `excluir-reserva-${reserva}`,
      `anexar-${reserva}`,
      `apagar-anexo-${anexo.id}`,
    ])
      await expect(bia.page.getByTestId(id), id).toHaveCount(0);

    // Apagar pela tela.
    await ana.page.goto(`/admin/viagens/${viagem}/reservas`);
    await abrirReserva(ana.page, reserva);
    await ana.page.getByTestId(`apagar-anexo-${anexo.id}`).click();
    await ana.page.getByTestId('confirmar').click();
    await expect(ana.page.getByTestId(`anexo-${anexo.id}`)).toHaveCount(0);
    expect(await sql(`SELECT 1 FROM anexo WHERE reserva_id = '${reserva}'`)).toEqual([]);
    const depois = await api(bia.page, 'GET', `/api/viagens/${viagem}/reservas/${reserva}/anexos/${anexo.id}`);
    expect(depois.status).toBe(404);
    await ana.ctx.close();
    await bia.ctx.close();
  });

  test('C17: arrastar dois arquivos para a reserva → os dois chegam ao servidor com os bytes certos', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const viagem = await criarViagemPelaTela(ana.page, 'Arrastar F03');
    const reserva = await criarReservaPelaTela(ana.page, viagem, 'Hotel');
    const arquivos = [
      { name: 'foto.png', mimeType: 'image/png', bytes: [...randomBytes(50_000)] },
      { name: 'passe.pkpass', mimeType: 'application/vnd.apple.pkpass', bytes: [...randomBytes(20_000)] },
    ];
    const dt = await ana.page.evaluateHandle((lista) => {
      const d = new DataTransfer();
      for (const f of lista) d.items.add(new File([new Uint8Array(f.bytes)], f.name, { type: f.mimeType }));
      return d;
    }, arquivos);
    for (const tipo of ['dragenter', 'dragover', 'drop'])
      await ana.page.getByTestId(`reserva-${reserva}`).dispatchEvent(tipo, { dataTransfer: dt });
    await expect
      .poll(async () => (await reservas(ana.page, viagem)).find((r) => r.id === reserva)!.anexos.length, {
        timeout: 30_000,
      })
      .toBe(2);
    const lista = (await reservas(ana.page, viagem)).find((r) => r.id === reserva)!.anexos;
    for (const f of arquivos) {
      const a = lista.find((x) => x.nome === f.name)!;
      expect(a, f.name).toBeTruthy();
      const bytes = await ana.page.evaluate(async (url) => {
        const eu = (await (await fetch('/api/me')).json()) as { id: string };
        const r = await fetch(url, { headers: { 'X-Conta': eu.id } });
        return [...new Uint8Array(await r.arrayBuffer())];
      }, `/api/viagens/${viagem}/reservas/${reserva}/anexos/${a.id}`);
      expect(sha(Buffer.from(bytes)), f.name).toBe(sha(Buffer.from(f.bytes)));
    }
    await ana.ctx.close();
  });

  test('B5: sem internet no envio → "Sem conexão" e nada gravado no D1', async ({ browser }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const viagem = await criarViagemPelaTela(ana.page, 'Offline F03');
    const reserva = await criarReservaPelaTela(ana.page, viagem, 'Trem');
    await ana.ctx.setOffline(true);
    await abrirReserva(ana.page, reserva);
    await ana.page
      .getByTestId(`anexar-${reserva}`)
      .setInputFiles({ name: 'offline.pdf', mimeType: 'application/pdf', buffer: randomBytes(1000) });
    await expect(ana.page.getByTestId('erro')).toContainText('Sem conexão');
    await ana.ctx.setOffline(false);
    expect(await sql(`SELECT 1 FROM anexo WHERE reserva_id = '${reserva}'`)).toEqual([]);
    await ana.ctx.close();
  });

  test('Telas: arquivo com extensão fora da lista → erro na tela e nada no D1 (servidor de verdade)', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser, 'Ana');
    const viagem = await criarViagemPelaTela(ana.page, 'Tipo F03');
    const reserva = await criarReservaPelaTela(ana.page, viagem, 'Show');
    // O `accept` do campo não impede setInputFiles; o servidor recusa pela extensão.
    await abrirReserva(ana.page, reserva);
    await ana.page
      .getByTestId(`anexar-${reserva}`)
      .setInputFiles({ name: 'pagina.html', mimeType: 'text/html', buffer: Buffer.from('<script>alert(1)</script>') });
    await expect(ana.page.getByTestId('erro')).toBeVisible();
    expect(await sql(`SELECT 1 FROM anexo WHERE reserva_id = '${reserva}'`)).toEqual([]);
    await ana.ctx.close();
  });
});
