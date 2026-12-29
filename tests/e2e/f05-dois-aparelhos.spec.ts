import type { Page } from '@playwright/test';
import { abrirEdicaoGasto, EDITAR_GASTO, GASTOS, LANCAR, LER_GASTOS, novoGasto, preencher, salvar } from './f05-apoio';
import { abrirDevendo, abrirMarcar, folhaAcerto, semCamada } from './f05-acertos-apoio';
import { painel, SEM_REDE } from './f14-tela-apoio';
import { expect, test } from './helpers';

// F05, PR 4: G39 (P496), os textos do conflito com uma mudança da própria pessoa, no iPhone e no /admin; e G33, a parte que diz
// que no iPhone Enter continua como antes: não salva. API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const conflito = (page: Page) => page.getByTestId('gasto-conflito');
const MUDOU = 'Uma mudança sua neste gasto já tinha sido gravada.';
const EXCLUIU = 'Você já tinha excluído este gasto. Não dá mais para salvar.';
/** Gastos do aparelho do perfil, com a folha de edição do `g1` aberta e £20,00 digitadas. */
async function editando(page: Page, projeto: string) {
  const x = await abrirDevendo(page, { caminho: `${projeto === 'desktop' ? '/admin' : ''}${GASTOS}` });
  await abrirEdicaoGasto(page, 'g1');
  await preencher(page, '20', 'Museu inventado');
  return x;
}

test('G39: a própria pessoa mudou o gasto em outra aba: o texto novo, com os valores de agora; Salvar de novo grava', async ({
  page,
}, info) => {
  const { g } = await editando(page, info.project.name);
  g.editar('g1', 'ana', { valor: 1777, descricao: 'Almoço inventado' });
  await salvar(page).click();
  for (const t of [MUDOU, '£17,77', 'Almoço inventado']) await expect(conflito(page)).toContainText(t);
  await expect(conflito(page)).not.toContainText('em outro lugar');
  await salvar(page).click();
  await semCamada(page);
  expect(g.porId('g1')).toMatchObject({ valor: 2000, descricao: 'Museu inventado' });
});

test('G39: a própria pessoa excluiu o gasto em outra aba: o texto novo, e Salvar desligado', async ({ page }, info) => {
  const { m, g } = await editando(page, info.project.name);
  g.excluir('g1', 'ana');
  await salvar(page).click();
  await expect(conflito(page)).toContainText(EXCLUIU);
  await expect(conflito(page)).not.toContainText('em outro lugar');
  await expect(salvar(page)).toBeDisabled();
  expect(await m.contarEnviadosDepois(EDITAR_GASTO)).toBe(1);
});

test('G39: resposta e releitura perdidas na mesma folha, e outro valor: o texto novo, com o que já foi gravado', async ({
  page,
}, info) => {
  const { m, g } = await editando(page, info.project.name);
  m.perder(EDITAR_GASTO);
  m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
  await salvar(page).click();
  await expect(page.getByTestId('erro').filter({ visible: true }).first()).toBeVisible();
  expect(g.porId('g1')).toMatchObject({ rev: 2, valor: 2000 });
  m.religar();
  await page.getByTestId('gasto-valor').fill('30');
  await salvar(page).click();
  for (const t of [MUDOU, '£20,00']) await expect(conflito(page)).toContainText(t);
  await expect(conflito(page)).not.toContainText('em outro lugar');
});

test('G33: no iPhone, Enter continua como antes: no gasto e no pagamento, não salva, não pergunta nem fecha', async ({
  page,
}, info) => {
  test.skip(info.project.name === 'desktop', 'no computador, Enter salva: f05-computador.spec.ts');
  const { m } = await abrirDevendo(page);
  const folha = await novoGasto(page);
  await preencher(page, '20', 'Museu inventado');
  for (const id of ['gasto-valor', 'gasto-descricao', 'gasto-dia']) {
    await page.getByTestId(id).focus();
    await page.keyboard.press('Enter');
    expect(await m.contarEnviadosDepois(LANCAR), id).toBe(0);
    await expect(folha, id).toBeVisible();
    await expect(painel(page), id).toHaveCount(0);
  }
  await page.getByTestId('fechar-folha').click();
  await page.getByTestId('confirmar').click();
  await semCamada(page);
  await abrirMarcar(page, 'bia');
  await page.getByTestId('acerto-valor').press('Enter');
  await page.waitForTimeout(300);
  await expect(painel(page)).toHaveCount(0);
  await expect(folhaAcerto(page)).toBeVisible();
});
