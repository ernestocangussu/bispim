import type { Browser, BrowserContext, Page } from '@playwright/test';
import { autenticadorVirtual, contextoNovo, criarConta, expect, nomeUnico, TEM_BANCO, test } from './helpers';

// F17, PR 2, de ponta a ponta: a tela do computador busca o voo no servidor de verdade (wrangler dev, e2e:server),
// que consulta a AeroDataBox falsa (aerodatabox-falso.ts, na 8790). Chromium com passkey virtual, porque o servidor de
// verdade exige sessão. Cobre C9, C10, C13 (pela tela) e C15 (atribuição no formulário). Regra e cálculo, sem tela:
// tests/unit/f17-busca-voo.test.ts. Mensagens de erro de cada caso e o detalhe: f17-busca-voo.spec.ts (API simulada).

test.skip(!TEM_BANCO, 'precisa dos servidores locais (app e AeroDataBox falsa)');

const FALSO = 'http://localhost:8790';
/** C9 pede a busca em 10/03/2027. A API só aceita até ontem (UTC): depois disso, uma data válida (o falso ignora a data). */
const DATA_BUSCA =
  Date.now() < Date.UTC(2027, 2, 10) ? '2027-03-10' : new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
const PREENCHER_A_MAO = 'Você pode preencher à mão';

interface Pessoa {
  ctx: BrowserContext;
  page: Page;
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
      return { status: r.status, json: (t ? JSON.parse(t) : {}) as unknown };
    },
    [metodo, caminho, corpo] as const,
  );
}

async function pessoaNova(browser: Browser): Promise<Pessoa> {
  const { ctx, page } = await contextoNovo(browser);
  await autenticadorVirtual(page);
  await page.goto('/');
  await criarConta(page, nomeUnico('Ana'));
  return { ctx, page };
}

async function criarViagemPelaTela(page: Page): Promise<string> {
  await page.goto('/admin/nova');
  await page.getByTestId('campo-nome-viagem').fill('Londres');
  await page.getByTestId('campo-inicio').fill('2027-03-01');
  await page.getByTestId('campo-fim').fill('2027-03-20');
  await page.getByTestId('salvar-viagem').click();
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Londres');
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

type Item = Record<string, unknown> & { id: string; tipo: string; titulo: string };
async function reservas(page: Page, viagem: string): Promise<Item[]> {
  const r = await api(page, 'GET', `/api/viagens/${viagem}/reservas`);
  expect(r.status).toBe(200);
  return r.json as Item[];
}

/** Abre o formulário de reserva nova, tipo voo, e busca o número na data. */
async function buscarNaTela(page: Page, viagem: string, numero: string) {
  await page.goto(`/admin/viagens/${viagem}/reservas`);
  await page.getByTestId('nova-reserva').click();
  await page.getByTestId('campo-tipo').selectOption('voo');
  await page.getByTestId('campo-numero').fill(numero);
  await page.getByTestId('campo-inicio-data').fill(DATA_BUSCA);
  await page.getByTestId('buscar-voo').click();
}
const cartoes = (page: Page) => page.locator('[data-testid^="voo-encontrado-"]');
const usar = (page: Page) => page.locator('[data-testid^="usar-voo-"]');
const campo = (page: Page, nome: string) => page.getByTestId(`campo-${nome}`);

async function pedidosNoFalso(numero: string) {
  const r = await fetch(`${FALSO}/__pedidos?numero=${numero}`);
  return (await r.json()) as { caminho: string; consulta: Record<string, string>; chave: string | null }[];
}

async function conferirAtribuicao(page: Page) {
  const atribuicao = page.getByTestId('atribuicao-voo');
  await expect(atribuicao).toBeVisible();
  await expect(atribuicao).toContainText('Dados de voo: AeroDataBox');
  const link = page.locator('[data-testid="atribuicao-voo"] a, a[data-testid="atribuicao-voo"]');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute('href', /^https:\/\/aerodatabox\.com\/?$/);
  await expect(link).toHaveAttribute('target', '_blank');
  const rel = ((await link.getAttribute('rel')) ?? '').toLowerCase().split(/\s+/);
  expect(rel).toContain('noopener');
  expect(rel, 'os termos proíbem noreferrer').not.toContain('noreferrer');
  // Abaixo dos cartões.
  const ultimo = await cartoes(page).last().boundingBox();
  expect((await atribuicao.boundingBox())!.y).toBeGreaterThan(ultimo!.y);
}

test.describe('F17 PR 2 de ponta a ponta: buscar o voo pela tela', () => {
  test.describe.configure({ timeout: 120_000 });

  test('C9/C15: "ab 1234" em 10/03/2027 → um cartão com atribuição; "Usar estes dados" preenche, nada é gravado antes de Salvar, salvar grava o que está na tela e a lista ordena pelo UTC', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser);
    const { page } = ana;
    const viagem = await criarViagemPelaTela(page);
    // 23:30 em Lisboa (23:30 UTC do dia 10) vem antes do voo das 22:00 em São Paulo (01:00 UTC do dia 11).
    const trem = await api(page, 'POST', `/api/viagens/${viagem}/reservas`, {
      tipo: 'trem',
      titulo: 'Trem noturno',
      inicio: { local: '2027-03-10T23:30', fuso: 'Europe/Lisbon' },
    });
    expect(trem.status, JSON.stringify(trem.json)).toBe(201);
    const idTrem = (trem.json as { id: string }).id;

    await buscarNaTela(page, viagem, 'ab 1234');
    await expect(cartoes(page)).toHaveCount(1);
    await expect(cartoes(page).first()).toContainText(/AB 1234\s*·\s*GRU 22:00\s*→\s*LHR 13:40\s*\+1/);
    await conferirAtribuicao(page);

    // O servidor de verdade pediu à AeroDataBox falsa, com a chave do ambiente e a consulta da spec.
    const pedidos = await pedidosNoFalso('AB1234');
    expect(pedidos.length).toBeGreaterThanOrEqual(1);
    expect(pedidos[0]).toMatchObject({
      caminho: `/flights/number/AB1234/${DATA_BUSCA}`,
      consulta: { dateLocalRole: 'Departure', withAircraftImage: 'false', withLocation: 'false' },
      chave: 'chave-falsa-aerodatabox-e2e',
    });

    await usar(page).first().click();
    const esperado: [string, string][] = [
      ['empresa', 'Linhas Exemplo'],
      ['numero', 'AB 1234'],
      ['origem', 'São Paulo Guarulhos (GRU)'],
      ['destino', 'Londres Heathrow (LHR)'],
      ['inicio-data', '2027-03-10'],
      ['inicio-hora', '22:00'],
      ['inicio-fuso', 'America/Sao_Paulo'],
      ['fim-data', '2027-03-11'],
      ['fim-hora', '13:40'],
      ['fim-fuso', 'Europe/London'],
      ['titulo', 'AB 1234 GRU → LHR'],
    ];
    for (const [nome, valor] of esperado) await expect(campo(page, nome), nome).toHaveValue(valor);
    expect(
      (await reservas(page, viagem)).map((r) => r.id),
      'nada gravado antes de Salvar',
    ).toEqual([idTrem]);

    // Tudo continua editável: o que vai é o que está na tela.
    await expect(campo(page, 'empresa')).toBeEditable();
    await campo(page, 'empresa').fill('Linhas Exemplo S.A.');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);

    const voo = (await reservas(page, viagem)).find((r) => r.tipo === 'voo');
    expect(voo, 'voo gravado').toBeTruthy();
    expect(voo).toMatchObject({
      titulo: 'AB 1234 GRU → LHR',
      empresa: 'Linhas Exemplo S.A.',
      numero: 'AB 1234',
      origem: 'São Paulo Guarulhos (GRU)',
      destino: 'Londres Heathrow (LHR)',
      inicio: { local: '2027-03-10T22:00', fuso: 'America/Sao_Paulo', utc: Date.UTC(2027, 2, 11, 1, 0) },
      fim: { local: '2027-03-11T13:40', fuso: 'Europe/London', utc: Date.UTC(2027, 2, 11, 13, 40) },
    });
    await expect(page.getByTestId(`horario-${voo!.id}`)).toHaveText(/^22:00 BRT → 13:40 \S+ \+1$/);
    const y = async (id: string) => (await page.getByTestId(`reserva-${id}`).boundingBox())!.y;
    expect(await y(idTrem), 'o trem (23:30 UTC) vem antes do voo (01:00 UTC)').toBeLessThan(await y(voo!.id));
    await ana.ctx.close();
  });

  test('C10: dois trechos → dois cartões; usar o segundo preenche os dados dele', async ({ browser }) => {
    const ana = await pessoaNova(browser);
    const { page } = ana;
    const viagem = await criarViagemPelaTela(page);
    await buscarNaTela(page, viagem, 'CD 5678');
    await expect(cartoes(page)).toHaveCount(2);
    await expect(cartoes(page).nth(0)).toContainText(/CD 5678\s*·\s*GRU 22:00\s*→\s*LIS 12:00\s*\+1/);
    await expect(cartoes(page).nth(1)).toContainText(/CD 5678\s*·\s*LIS 14:00\s*→\s*LHR 16:40/);
    await expect(cartoes(page).nth(1)).not.toContainText(/[+\-−]1/);
    await expect(page.getByTestId('atribuicao-voo')).toBeVisible();
    await usar(page).nth(1).click();
    const esperado: [string, string][] = [
      ['empresa', 'Linhas Exemplo'],
      ['numero', 'CD 5678'],
      ['origem', 'Lisboa Humberto Delgado (LIS)'],
      ['destino', 'Londres Heathrow (LHR)'],
      ['inicio-data', '2027-03-11'],
      ['inicio-hora', '14:00'],
      ['inicio-fuso', 'Europe/Lisbon'],
      ['fim-data', '2027-03-11'],
      ['fim-hora', '16:40'],
      ['fim-fuso', 'Europe/London'],
      ['titulo', 'CD 5678 LIS → LHR'],
    ];
    for (const [nome, valor] of esperado) await expect(campo(page, nome), nome).toHaveValue(valor);
    await ana.ctx.close();
  });

  test('Borda: codeshare (P218): busca "LA 3000", a AeroDataBox falsa devolve o voo JJ 3000 → o cartão, o campo número, o título e a reserva salva trazem LA 3000', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser);
    const { page } = ana;
    const viagem = await criarViagemPelaTela(page);
    await buscarNaTela(page, viagem, 'LA 3000');
    await expect(cartoes(page)).toHaveCount(1);
    await expect(cartoes(page).first()).toContainText(/LA ?3000\s*·\s*GRU 22:00\s*→\s*LHR 13:40\s*\+1/);
    await expect(cartoes(page).first()).not.toContainText('JJ');
    expect((await pedidosNoFalso('LA3000')).length, 'a busca chegou ao falso').toBeGreaterThanOrEqual(1);
    await usar(page).first().click();
    await expect(campo(page, 'numero')).toHaveValue(/^LA ?3000$/);
    await expect(campo(page, 'titulo')).toHaveValue(/^LA ?3000 GRU → LHR$/);
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    const [voo] = await reservas(page, viagem);
    expect(voo).toMatchObject({ tipo: 'voo', numero: expect.stringMatching(/^LA ?3000$/) });
    expect(JSON.stringify(voo)).not.toContain('JJ');
    await ana.ctx.close();
  });

  test('C13: a API responde 429, 500 ou demora 6 s → a tela diz que a busca não está disponível e que dá para preencher à mão; o formulário continua usável e salva', async ({
    browser,
  }) => {
    const ana = await pessoaNova(browser);
    const { page } = ana;
    const viagem = await criarViagemPelaTela(page);
    await page.goto(`/admin/viagens/${viagem}/reservas`);
    await page.getByTestId('nova-reserva').click();
    await page.getByTestId('campo-tipo').selectOption('voo');
    await page.getByTestId('campo-inicio-data').fill(DATA_BUSCA);
    for (const numero of ['EF0429', 'EF0500', 'EF0006']) {
      await campo(page, 'numero').fill(numero);
      await page.getByTestId('buscar-voo').click();
      const erro = page.getByTestId('erro-busca-voo');
      await expect(erro, numero).toBeVisible({ timeout: 15_000 });
      await expect(erro, numero).toContainText(PREENCHER_A_MAO);
      await expect(erro, numero).toContainText(/não está disponível|indisponível/i);
      await expect(cartoes(page), numero).toHaveCount(0);
      expect((await pedidosNoFalso(numero)).length, `${numero} chegou ao falso`).toBeGreaterThanOrEqual(1);
    }
    // Preenche à mão e salva.
    await campo(page, 'titulo').fill('Voo à mão');
    await campo(page, 'empresa').fill('Linhas Exemplo');
    await campo(page, 'numero').fill('EF 0006');
    await campo(page, 'origem').fill('GRU');
    await campo(page, 'inicio-data').fill(DATA_BUSCA);
    await campo(page, 'inicio-hora').fill('22:00');
    await campo(page, 'inicio-fuso').selectOption('America/Sao_Paulo');
    await page.getByTestId('salvar-reserva').click();
    await expect(page.getByTestId('form-reserva')).toHaveCount(0);
    expect(await reservas(page, viagem)).toEqual([
      expect.objectContaining({
        tipo: 'voo',
        titulo: 'Voo à mão',
        empresa: 'Linhas Exemplo',
        numero: 'EF 0006',
        origem: 'GRU',
        // São Paulo sem horário de verão desde 2019: 22:00 é sempre -03:00.
        inicio: {
          local: `${DATA_BUSCA}T22:00`,
          fuso: 'America/Sao_Paulo',
          utc: Date.parse(`${DATA_BUSCA}T22:00:00-03:00`),
        },
      }),
    ]);
    await ana.ctx.close();
  });
});
