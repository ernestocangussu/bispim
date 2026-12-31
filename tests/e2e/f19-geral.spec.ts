import type { Page } from '@playwright/test';
import { abrir, cena, circulo, LER, noCaminho, simularF19, type MundoF19 } from './f19-apoio';
import { LISTA } from './f03-tela-apoio';
import { LER as LER_LUGARES } from './f10-apoio';
import { SEM_REDE } from './f14-tela-apoio';
import { esperarLeitura } from './f16-navegar';
import { expect, test } from './helpers';

// F19, PR 2, C24: o que falta no checklist, em "A resolver", na Visão geral do computador. API simulada. A conta em si
// (`faltam`) está em tests/scripts/f19-checklist.test.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo', viewport: { width: 1280, height: 800 } });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'a Visão geral só existe no computador');
});

const GERAL = '/admin/viagens/praia';
const E500 = { status: 500, json: { erro: 'interno' } };
const falta = (page: Page) => page.getByTestId('checklist-a-resolver');
/** O que o cartão e a linha dizem que falta. */
const conta = async (page: Page, id: string) =>
  /Faltam? .*(para você|do grupo)/.exec((await page.getByTestId(id).innerText()).replace(/\s+/g, ' '))?.[0];

const CASOS: { nome: string; marcar: Record<string, string[]>; tem: RegExp; naoTem?: RegExp }[] = [
  { nome: 'para a pessoa e para o grupo', marcar: {}, tem: /Faltam 2 para você e 1 do grupo/ },
  { nome: 'só para a pessoa', marcar: { carro: ['bia'] }, tem: /Faltam 2 para você/, naoTem: /do grupo/ },
  { nome: 'só para o grupo', marcar: { pass: ['ana'], rem: ['ana'] }, tem: /1 do grupo/, naoTem: /para você/ },
];
const marcar = (m: MundoF19, marcas: Record<string, string[]>) => {
  for (const [id, quem] of Object.entries(marcas)) m.itemPorId(id)!.marcas = quem;
};

for (const c of CASOS)
  test(`C24: falta ${c.nome}: a linha está em "A resolver", com a mesma conta do cartão do iPhone, e leva ao checklist`, async ({
    page,
  }) => {
    await abrir(
      page,
      (m) => {
        cena(m);
        marcar(m, c.marcar);
      },
      GERAL,
    );
    await expect(page.getByTestId('a-resolver').getByTestId('checklist-a-resolver')).toHaveCount(1);
    await expect(falta(page)).toContainText(c.tem);
    if (c.naoTem) await expect(falta(page)).not.toContainText(c.naoTem);
    await esperarLeitura(page);
    const aqui = await conta(page, 'checklist-a-resolver');
    expect(aqui).toBeTruthy();
    await page.goto('/viagens/praia');
    await expect(page.getByTestId('cartao-checklist')).toContainText(c.tem);
    expect(await conta(page, 'cartao-checklist')).toBe(aqui);
    await esperarLeitura(page);

    await page.goto(GERAL);
    const alvo = falta(page).locator('a, button').or(falta(page)).last();
    await alvo.focus();
    await page.keyboard.press('Enter');
    await noCaminho(page, `${GERAL}/checklist`);
    await expect(circulo(page, 'pass')).toBeVisible();
    await expect(page.getByTestId('aba-checklist')).toHaveAttribute('aria-current', 'page');
  });

for (const [nome, preparo] of [
  ['tudo feito, mesmo com alguém ainda por fazer o seu', { pass: ['ana'], rem: ['ana'], carro: ['bia'] }],
  ['sem itens', null],
] as const)
  test(`C24: ${nome}: a linha não existe`, async ({ page }) => {
    await abrir(
      page,
      (m) => {
        cena(m);
        if (preparo) marcar(m, preparo as unknown as Record<string, string[]>);
        else m.itens = [];
      },
      GERAL,
    );
    await expect(page.getByTestId('grupo-geral')).toBeVisible();
    await esperarLeitura(page);
    await expect(falta(page)).toHaveCount(0);
    await expect(page.getByTestId('a-resolver'), 'sem mais nada a resolver').toHaveCount(0);
  });

test('C24: a linha some ao fazer o que faltava e volta quando outra pessoa desmarca', async ({ page }) => {
  const m = await abrir(
    page,
    (m) => {
      cena(m);
      marcar(m, { pass: ['ana'], rem: ['ana'] });
    },
    GERAL,
  );
  await expect(falta(page)).toContainText(/1 do grupo/);
  await page.getByTestId('aba-checklist').click();
  await circulo(page, 'carro').click();
  await expect.poll(() => m.itemPorId('carro')!.marcas).toEqual(['ana']);
  await page.getByTestId('aba-geral').click();
  await expect(page.getByTestId('grupo-geral')).toBeVisible();
  await expect(falta(page)).toHaveCount(0);
  await esperarLeitura(page);
  m.itemPorId('carro')!.marcas = [];
  await page.getByTestId('atualizar').click();
  await expect(falta(page)).toContainText(/1 do grupo/);
});

for (const [quando, agora, aparece] of [
  ['no fim do último dia', '2027-01-20T23:50:00-03:00', true],
  ['no dia seguinte ao fim (encerrada)', '2027-01-21T00:10:00-03:00', false],
] as const)
  test(`C24: ${quando}, faltando itens: a linha ${aparece ? 'aparece' : 'não existe'}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(agora));
    await abrir(page, undefined, GERAL);
    await expect(page.getByTestId('grupo-geral')).toBeVisible();
    await esperarLeitura(page);
    await expect(falta(page)).toHaveCount(aparece ? 1 : 0);
  });

test('C24 e C18 (interpretação 2): com o checklist carregando e com erro, a linha diz isso, sem número nem "Tudo pronto"; depois, a conta', async ({
  page,
}) => {
  const m = await simularF19(page);
  const soltar = m.segurar(LER);
  m.regra(LER, E500, 'resposta', 1);
  await page.goto(GERAL);
  await expect(page.getByTestId('grupo-geral')).toBeVisible();
  const afirma = /Falta|Tudo pronto|para você|do grupo|Documentos, mala/;
  await expect(falta(page)).toContainText(/Checklist/i);
  await expect(falta(page)).toContainText(/Carregando/i);
  await expect(falta(page)).not.toContainText(afirma);
  soltar();
  await expect(falta(page)).not.toContainText(/Carregando/i);
  await expect(falta(page)).toContainText(/checklist/i);
  await expect(falta(page)).toContainText(/não/i);
  await expect(falta(page)).not.toContainText(afirma);
  await esperarLeitura(page);
  await page.getByTestId('atualizar').click();
  await expect(falta(page)).toContainText('Faltam 2 para você e 1 do grupo');
});

for (const [quais, pedido] of [
  ['as reservas', LISTA],
  ['os lugares', LER_LUGARES],
] as const)
  test(`C24 (interpretação 3): com ${quais} em erro, a Visão geral diz o erro e não afirma que está tudo pronto; ao tentar de novo, a linha aparece`, async ({
    page,
  }) => {
    const m = await simularF19(page);
    m.regra(pedido, SEM_REDE, 'resposta', 99);
    await page.goto(GERAL);
    await expect(page.getByTestId('carregar-geral')).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/Tudo pronto/);
    // O checklist continua ao alcance pela barra lateral.
    await expect(page.getByTestId('aba-checklist')).toBeVisible();
    await esperarLeitura(page);
    m.religar();
    await page.getByTestId('carregar-geral').click();
    await expect(falta(page)).toContainText('Faltam 2 para você e 1 do grupo');
  });
