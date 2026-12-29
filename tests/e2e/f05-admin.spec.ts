import { MundoF10, simularF10 } from './f10-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { abrirOpcoes, esperarLeitura } from './f16-navegar';
import { painel } from './f14-tela-apoio';
import { expect, test } from './helpers';

// F05, PR 1, G15b, na tela do computador: excluir a viagem com dívida aberta. A regra: tests/unit/f05-viagem.test.ts.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'a viagem se exclui no /admin');
});

test('G15b: a confirmação diz que os gastos de todos somem; com dívida aberta, a tela diz por quê, e a viagem fica', async ({
  page,
}) => {
  const m: MundoF10 = await simularF10(page, (m) => {
    m.viagem({ id: 'v1', nome: 'Praia', criador: m.pessoa('Ana', 'ana') });
    m.entrarComo(m.pessoas.get('ana')!);
  });
  await recuperacaoSimulada(page, true);
  m.regra(/^DELETE \/api\/viagens\/v1$/, { status: 409, json: { erro: 'ha_saldo_aberto' } });
  await page.goto('/admin/viagens/v1');
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  await esperarLeitura(page);
  await abrirOpcoes(page);
  await page.getByTestId('excluir-viagem').click();
  await expect(painel(page)).toContainText(/gastos de todos/i);
  await page.getByTestId('confirmar').click();
  const erro = page.getByTestId('erro');
  await expect(erro).toBeVisible();
  // A causa, em português, e não um "tente de novo" genérico.
  await expect(erro).toContainText(/dívida|saldo|deve|acert/i);
  // G38 (P485, PR 4): cita a seção Gastos, que agora existe no /admin.
  await expect(erro).toContainText('acerte as contas em Gastos antes.');
  await expect(erro).not.toContainText('ha_saldo_aberto');
  await expect(page.getByTestId('titulo-viagem')).toHaveText('Praia');
  expect(m.viagens).toHaveLength(1);
});
