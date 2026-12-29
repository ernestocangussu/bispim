import type { Locator, Page } from '@playwright/test';
import { J, type MundoF10 } from './f10-apoio';
import {
  abrirDetalhe,
  abrirEdicaoGasto,
  abrirGastos,
  folhaGasto,
  type Gastos,
  linha,
  novoGasto,
  preencher,
  salvar,
  avisoSaiu,
  erroDoGasto,
  mudarMembros,
} from './f05-apoio';
import { abrirMarcar, par, perguntar, semCamada } from './f05-acertos-apoio';
import { conferir } from './f05-largura-apoio';
import type { ViagemSim } from './f14-tela-apoio';
import { alcancavel } from './f16-apoio';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F05, PR 4, G31 e G32: Gastos no /admin em 900 e 1280 por 800 px, nos dois temas, com 20 membros e nomes e valores no limite.
// Só no `desktop` (Chromium), com as medidas explícitas; as larguras do iPhone estão nos outros arquivos. API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'o /admin é do computador');
});

const CAMINHO = '/admin/viagens/v1/gastos';
const NOME = 'Maria Fernanda de Albuquerque Cavalcanti de Souza Figueiredo';
const LONGA = 'Jantar inventado no restaurante do farol velho da praia grande, com sobremesa, oito'.slice(0, 80);
const MAX = 99_999_999;
const parte = (id: string) => `[data-testid="${id}"]`;

/** 20 membros; gastos de cada jeito, um com histórico, um excluído e um de que a Ana foi tirada; pares e pagamentos no máximo. */
function cheia(g: Gastos, v: ViagemSim, m: MundoF10) {
  m.pessoas.get('bia')!.nome = NOME;
  for (let i = 0; i < 18; i++)
    v.ativos.push(m.pessoa(i ? `${String(i).padStart(2, '0')} ${NOME}`.slice(0, 60) : 'W'.repeat(60), `p${i}`).id);
  const menosDois = v.ativos.filter((p) => p !== 'p0' && p !== 'p1');
  g.por(v, { id: 'max', descricao: LONGA, total: MAX, pessoas: ['p1'] });
  g.por(v, { id: 'deve', criadoPor: 'p0', pagador: 'p0', total: MAX, pessoas: ['ana'] });
  g.por(v, { id: 'todos', total: 1900, pessoas: menosDois });
  g.por(v, { id: 'cheio', descricao: 'W'.repeat(80), moeda: 'BRL', valor: MAX, total: MAX, informado: true });
  g.editar('cheio', 'bia', { descricao: LONGA, dia: J(13) });
  g.editar('cheio', 'bia', { valor: MAX - 1, total: MAX - 1, pagador: 'bia' });
  g.por(v, {
    ...{ id: 'cambio', descricao: 'W'.repeat(80), pagador: 'bia', moeda: 'BRL', valor: MAX },
    ...{ total: 13_671_706, taxaDia: J(11) },
  });
  g.por(v, { id: 'fora', descricao: 'W'.repeat(80), total: MAX });
  g.excluir('fora', 'bia');
  g.por(v, { id: 'tirado', descricao: 'W'.repeat(80), criadoPor: 'bia', pagador: 'bia', total: MAX, pessoas: ['ana'] });
  g.editar('tirado', 'bia', { pessoas: ['bia'] });
  g.porAcerto(v, { id: 'vale', valor: MAX });
  g.porAcerto(v, { id: 'desfeito', valor: MAX });
  g.desfazer('desfeito', 'bia');
}
async function fechar(page: Page) {
  await page.getByTestId('fechar-folha').click();
  await semCamada(page);
}

for (const width of [900, 1280])
  for (const tema of ['light', 'dark'] as const) {
    const nome = `${width} px, tema ${tema === 'light' ? 'claro' : 'escuro'}`;
    const abrir = async (page: Page) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: tema });
      return abrirGastos(page, { caminho: CAMINHO, mais: cheia });
    };

    test(`G32: ${nome}: a lista, o detalhe e as contas do par inteiros`, async ({ page }) => {
      await abrir(page);
      for (const id of ['p0', 'p1']) await expect(par(page, id)).toContainText('£999.999,99');
      await conferir(page, `alto, ${nome}`, 'main');
      await page.getByTestId('gastos-excluidos').getByText('Excluídos (1)').click();
      await linha(page, 'fora').scrollIntoViewIfNeeded();
      await conferir(page, `fim da lista, ${nome}`, 'main');
      await abrirDetalhe(page, 'cheio');
      await expect(page.getByTestId('versao-1')).toBeAttached();
      await conferir(page, `detalhe, ${nome}`, parte('detalhe-gasto'));
      await page.getByTestId('versao-1').evaluate((e) => e.scrollIntoView({ block: 'end' }));
      await conferir(page, `histórico, ${nome}`, parte('detalhe-gasto'));
      await fechar(page);
      await par(page, 'bia').click();
      await expect(page.getByTestId('detalhe-par')).toBeVisible();
      await conferir(page, `par, ${nome}`, parte('detalhe-par'));
      await alcancavel(page.getByTestId('marcar-pago-bia'), 'marcar como pago');
      await fechar(page);
      await abrirMarcar(page, 'p0');
      await conferir(page, `pagamento, ${nome}`, parte('dialogo-acerto'));
      await alcancavel(page.getByTestId('salvar-acerto'), 'salvar o pagamento');
      await perguntar(page);
      await conferir(page, `pergunta, ${nome}`, '[role="alertdialog"]');
    });

    test(`G32: ${nome}: a folha do gasto novo e a da edição, com conflito, inteiras e com Salvar sempre à vista`, async ({
      page,
    }) => {
      const { g } = await abrir(page);
      const rolar = async (onde: string) => {
        await alcancavel(salvar(page), `Salvar, ${onde}, no alto`);
        for (const alvo of ['gasto-pessoa-p17', 'gasto-dia']) {
          await page.getByTestId(alvo).evaluate((e) => (e.closest('label') ?? e).scrollIntoView({ block: 'center' }));
          await alcancavel(salvar(page), `Salvar, ${onde}, com ${alvo} à vista`);
        }
        await conferir(page, `${onde}, rolada, ${nome}`, parte('dialogo-gasto'));
      };
      await novoGasto(page);
      await preencher(page, '999999,99', LONGA);
      await page.getByTestId('gasto-moeda-EUR').click();
      await expect(page.getByTestId('gasto-convertido')).toContainText('£');
      await conferir(page, `folha, ${nome}`, parte('dialogo-gasto'));
      await rolar('gasto novo');
      await page.getByTestId('fechar-folha').click();
      await page.getByTestId('confirmar').click();
      await semCamada(page);

      await abrirEdicaoGasto(page, 'cheio');
      await page.getByTestId('gasto-valor').fill('999999,97');
      await expect(page.getByTestId('gasto-total-antes')).toBeVisible();
      await page.getByTestId('gasto-total').fill('999999,99');
      g.editar('cheio', 'bia', { descricao: 'W'.repeat(80) });
      await salvar(page).click();
      await expect(page.getByTestId('gasto-conflito')).toBeVisible();
      await page.getByTestId('gasto-conflito').scrollIntoViewIfNeeded();
      await conferir(page, `conflito, ${nome}`, parte('dialogo-gasto'));
      await rolar('edição');
    });

    test(`G44, P516: ${nome}: três pessoas de nome longo saíram: o aviso, os dois erros e os nomes marcados, inteiros`, async ({
      page,
    }) => {
      const { v } = await abrir(page);
      await novoGasto(page);
      await preencher(page, '999999,99', LONGA);
      await page.getByTestId('gasto-pagador').selectOption('bia');
      const fora = ['bia', 'p0', 'p1'];
      await mudarMembros(
        page,
        v,
        v.ativos.filter((p) => !fora.includes(p)),
      );
      await expect(avisoSaiu(page)).toContainText('saíram da viagem');
      await salvar(page).click();
      for (const c of ['pagador', 'pessoas'] as const) await expect(erroDoGasto(page, c)).toHaveCount(1);
      for (const [onde, alvo] of [
        ['quem saiu', avisoSaiu(page)],
        ['erro de quem pagou', erroDoGasto(page, 'pagador')],
        ['erro de quem divide', erroDoGasto(page, 'pessoas')],
        ['quem saiu, no fim da divisão', page.getByTestId('gasto-pessoa-p1')],
      ] as const) {
        await alvo.evaluate((e) => (e.closest('label') ?? e).scrollIntoView({ block: 'center' }));
        await expect(alvo, onde).toBeInViewport({ ratio: 1 });
        await conferir(page, `${onde}, ${nome}`, '[data-testid="dialogo-gasto"]');
        await alcancavel(salvar(page), `Salvar, ${onde}`);
      }
    });
  }

test('G31: com 3 dívidas no alto, "Novo gasto" está à vista sem rolar, curto como "Novo lugar"', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await abrirGastos(page, {
    caminho: CAMINHO,
    mais: (g, v, m) => {
      for (const id of ['caio', 'duda']) v.ativos.push(m.pessoa(id === 'caio' ? 'Caio' : 'Duda', id).id);
      for (let i = 0; i < 12; i++) g.por(v, { id: `g${i}` });
    },
  });
  await expect(page.locator('[data-testid^="par-"]')).toHaveCount(3);
  const botao = page.getByTestId('novo-gasto');
  await alcancavel(botao, 'Novo gasto');
  await expect(botao).toBeInViewport({ ratio: 1 });
  const gasto = (await botao.boundingBox())!;
  await page.getByTestId('aba-lugares').click();
  const lugar = (await page.getByTestId('novo-lugar').first().boundingBox())!;
  expect(gasto.width, 'largura, perto da de "Novo lugar"').toBeLessThan(lugar.width * 1.5);
  expect(Math.abs(gasto.height - lugar.height), 'altura').toBeLessThanOrEqual(1);
});

test('G31: em 600 e 1280 px, a folha do gasto, o detalhe e o do par são janelas centradas', async ({ page }) => {
  await abrirGastos(page, { caminho: CAMINHO, mais: (g, v) => void g.por(v, { id: 'g1' }) });
  const centrada = async (folha: Locator, width: number) => {
    await esperarParada(page);
    const r = (await folha.boundingBox())!;
    const onde = `${width} px: ${JSON.stringify(r)}`;
    expect(Math.abs(r.x + r.width / 2 - width / 2), onde).toBeLessThanOrEqual(8);
    expect(Math.abs(r.y + r.height / 2 - 400), onde).toBeLessThanOrEqual(8);
    expect(r.width, onde).toBeLessThan(width);
    await fechar(page);
  };
  for (const width of [600, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await novoGasto(page);
    await centrada(folhaGasto(page), width);
    await centrada(await abrirDetalhe(page, 'g1'), width);
    await par(page, 'bia').click();
    await centrada(page.getByTestId('detalhe-par'), width);
  }
});
