import type { Locator, Page } from '@playwright/test';
import { type MundoF10 } from './f10-apoio';
import {
  abrirDetalhe,
  abrirEdicaoGasto,
  abrirGastos,
  type Gastos,
  GASTOS,
  novoGasto,
  preencher,
  salvar,
} from './f05-apoio';
import { semCamada } from './f05-acertos-apoio';
import { aumentar, comecoEFimAoRolar, conferir } from './f05-largura-apoio';
import type { ViagemSim } from './f14-tela-apoio';
import { alcancavel } from './f16-apoio';
import { expect, test } from './helpers';

// F05, PR 5, G54: dividir por valores com 20 pessoas, nomes longos e 999.999,99 em cada campo, nos dois temas. No iPhone, 393 px
// (iphone-pro) e 440 px (iphone-pro-max), com a letra em 100% e 125%; no `desktop`, o /admin em 900 e 1280 px. API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const NOME = 'Maria Fernanda de Albuquerque Cavalcanti de Souza Figueiredo';
const LONGA = 'Jantar inventado no restaurante do farol velho da praia grande, com sobremesa, oito'.slice(0, 80);
const MAX = 99_999_999;
const FOLHA = '[data-testid="dialogo-gasto"]';
const campo = (page: Page, id: string) => page.getByTestId(`gasto-${id}`);
const campos = (page: Page) => page.locator('[data-testid^="gasto-parte-"]:not([data-testid^="gasto-parte-final-"])');

/** 20 membros; um gasto convertido, por valores, com histórico, e um em libra, por valores. */
function cheia(g: Gastos, v: ViagemSim, m: MundoF10) {
  m.pessoas.get('bia')!.nome = NOME;
  for (let i = 0; i < 18; i++)
    v.ativos.push(m.pessoa(i ? `${String(i).padStart(2, '0')} ${NOME}`.slice(0, 60) : 'W'.repeat(60), `p${i}`).id);
  /** Quase tudo de uma pessoa só, e 1 centavo de cada uma das outras. */
  const quaseTudo = (dono: string) =>
    Object.fromEntries(v.ativos.map((p) => [p, p === dono ? MAX - v.ativos.length + 1 : 1]));
  const real = { moeda: 'BRL', valor: MAX, total: MAX, informado: true } as const;
  g.por(v, { id: 'real', descricao: LONGA, ...real, partes: quaseTudo('p0') });
  g.editar('real', 'bia', { partes: quaseTudo('p1') });
  g.por(v, { id: 'libra', descricao: 'W'.repeat(80), total: MAX, partes: quaseTudo('p1') });
}

/** O que foi digitado cabe no campo, que tem 44 px ou mais de altura. */
async function camposInteiros(page: Page, onde: string) {
  const ruins = await campos(page).evaluateAll((l) =>
    (l as HTMLInputElement[]).flatMap((e) => {
      const r = e.getBoundingClientRect();
      const corta = e.scrollWidth > e.clientWidth + 1;
      return corta || r.height < 43.99 || r.left < 0 || r.right > innerWidth
        ? [`${e.dataset.testid}: ${e.scrollWidth} em ${e.clientWidth} px, altura ${r.height}`]
        : [];
    }),
  );
  expect.soft(ruins, onde).toEqual([]);
}
async function mostrar(page: Page, alvo: Locator, onde: string) {
  await alvo.evaluate((e) => (e.closest('label') ?? e).scrollIntoView({ block: 'center' }));
  await expect(alvo, onde).toBeInViewport({ ratio: 1 });
  await conferir(page, onde, FOLHA);
  await alcancavel(salvar(page), `Salvar, ${onde}`);
}

/** O gasto novo, o convertido e o conflito, na folha; e o histórico, no detalhe. */
async function percorrer(page: Page, g: Gastos, nome: string) {
  await novoGasto(page);
  await preencher(page, '999999,99', LONGA);
  await page.getByTestId('divisao-valores').click();
  await expect(campos(page)).toHaveCount(20);
  await campo(page, 'parte-ana').fill('1');
  await mostrar(page, page.getByTestId('divisao-valores'), `os dois modos, ${nome}`);
  await mostrar(page, campo(page, 'parte-p0'), `o resto por igual, ${nome}`);
  for (const c of await campos(page).all()) await c.fill('999999,99');
  await camposInteiros(page, `campos, ${nome}`);
  await salvar(page).click();
  const erro = page.getByTestId('erro-gasto-divisao');
  await expect(erro).toContainText('Passou £18.999.999,81');
  await mostrar(page, erro, `passou, ${nome}`);
  await mostrar(page, campo(page, 'parte-p1'), `campos cheios, ${nome}`);
  for (const c of await campos(page).all()) await c.fill('40000');
  await mostrar(page, campo(page, 'dividir-proporcao'), `falta, ${nome}`);
  await alcancavel(campo(page, 'dividir-proporcao'), `dividir na proporção, ${nome}`);
  await campo(page, 'dividir-proporcao').click();
  await camposInteiros(page, `campos na proporção, ${nome}`);
  await mostrar(page, campo(page, 'desfazer-proporcao'), `desfazer, ${nome}`);
  await page.getByTestId('fechar-folha').click();
  await page.getByTestId('confirmar').click();
  await semCamada(page);

  await abrirEdicaoGasto(page, 'real');
  await mostrar(page, campo(page, 'parte-final-p1'), `partes gravadas, ${nome}`);
  await campo(page, 'valor').fill('999999,98');
  await campo(page, 'total').fill('999999,98');
  await salvar(page).click();
  await expect(erro).toBeVisible();
  await mostrar(page, campo(page, 'refazer-divisao'), `refazer, ${nome}`);
  await campo(page, 'refazer-divisao').click();
  await campo(page, 'parte-ana').fill('999999,00');
  await camposInteiros(page, `campos ao refazer, ${nome}`);
  await mostrar(page, campo(page, 'parte-final-p1'), `refeita, ${nome}`);
  g.editar('real', 'bia', { descricao: 'W'.repeat(80), partes: g.porId('real')!.partes });
  await salvar(page).click();
  // Com 20 nomes longos, o conflito é mais alto que a área visível.
  await expect(campo(page, 'conflito')).toContainText('£999.999,80');
  await comecoEFimAoRolar(campo(page, 'conflito'), `conflito, ${nome}`);
  await conferir(page, `conflito, ${nome}`, FOLHA);
  await alcancavel(salvar(page), `Salvar, conflito, ${nome}`);
  await page.getByTestId('fechar-folha').click();
  await page.getByTestId('confirmar').click();
  await semCamada(page);

  await abrirEdicaoGasto(page, 'libra');
  await expect(campo(page, 'parte-p1')).toHaveValue(/999\.?999,80/);
  await camposInteiros(page, `campos ao corrigir, ${nome}`);
  await mostrar(page, campo(page, 'parte-p1'), `corrigir em libra, ${nome}`);
  await page.getByTestId('fechar-folha').click();
  await semCamada(page);

  await abrirDetalhe(page, 'real');
  const versao = page.getByTestId('versao-1');
  await expect(versao).toContainText('£999.999,80');
  await comecoEFimAoRolar(versao, `histórico, ${nome}`);
  await conferir(page, `histórico, ${nome}`, '[data-testid="detalhe-gasto"]');
}

for (const tema of ['light', 'dark'] as const) {
  const cor = `tema ${tema === 'light' ? 'claro' : 'escuro'}`;
  for (const letra of [100, 125]) {
    const nome = `${cor}, letra em ${letra}%`;
    test(`G54: iPhone, ${nome}: os campos, as mensagens, o conflito e o histórico inteiros, com Salvar à vista`, async ({
      page,
    }, info) => {
      test.skip(info.project.name === 'desktop', 'as larguras do iPhone');
      test.slow();
      expect(page.viewportSize()!.width, 'largura do perfil').toBe(info.project.name === 'iphone-pro' ? 393 : 440);
      await page.emulateMedia({ colorScheme: tema });
      const { g } = await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await percorrer(page, g, nome);
    });
  }
  for (const width of [900, 1280]) {
    const nome = `${width} px, ${cor}`;
    test(`G54: /admin, ${nome}: os campos, as mensagens, o conflito e o histórico inteiros, com Salvar à vista`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== 'desktop', 'o /admin é do computador');
      test.slow();
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: tema });
      const { g } = await abrirGastos(page, { caminho: `/admin${GASTOS}`, mais: cheia });
      await percorrer(page, g, nome);
    });
  }
}
