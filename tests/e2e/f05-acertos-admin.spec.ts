import type { Page } from '@playwright/test';
import { type Gastos, LER_CONTAS, LER_GASTOS, simularGastos } from './f05-apoio';
import { simularF10 } from './f10-apoio';
import { abrirViagem, painel, SEM_REDE, type ViagemSim } from './f14-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { abrirMembro, abrirSairDaViagem } from './f16-navegar';
import { expect, test } from './helpers';

// F05, PR 2, G22, no computador: o aviso de contas abertas ao remover alguém e ao sair. API simulada.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'o /admin é do computador');
});

/** A Bia deve £5,00 à Ana, criadora, e £7,42 ao Caio. */
async function abrir(page: Page, eu: 'ana' | 'bia') {
  let v!: ViagemSim;
  let g!: Gastos;
  const m = await simularF10(page, (m) => {
    const [ana, bia, caio] = [m.pessoa('Ana', 'ana'), m.pessoa('Bia', 'bia'), m.pessoa('Caio', 'caio')];
    v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana, outros: [bia, caio] });
    g = simularGastos(m);
    g.por(v, { id: 'g1', pessoas: ['ana', 'bia'] });
    g.por(v, { id: 'g2', criadoPor: 'caio', pagador: 'caio', valor: 742, pessoas: ['bia'] });
    m.entrarComo(m.pessoas.get(eu)!);
  });
  await recuperacaoSimulada(page, true);
  await abrirViagem(page, v, 'grupo');
  return { m, v };
}
const contas = (page: Page) => painel(page).getByTestId('contas-ao-sair');

test('G22: remover no /admin: o valor só da própria dívida, da alheia só que existe, e não impede', async ({
  page,
}) => {
  const { v } = await abrir(page, 'ana');
  await abrirMembro(page, 'bia');
  await page.getByTestId('remover-bia').click();
  await expect(contas(page)).toContainText('Bia deve £5,00 a você');
  await expect(contas(page), 'G38 (PR 4): cita a seção Gastos').toContainText('Gastos');
  await expect(contas(page)).toContainText(/outra/i);
  await expect(painel(page)).not.toContainText(/7,42|Caio/);
  await page.getByTestId('confirmar').click();
  await expect.poll(() => v.ativos).toEqual(['ana', 'caio']);
});

test('G22: remover no /admin com a consulta falhando: diz que não deu para conferir, e não impede', async ({
  page,
}) => {
  const { m, v } = await abrir(page, 'ana');
  m.regra(LER_CONTAS, SEM_REDE, 'resposta', 99);
  await abrirMembro(page, 'caio');
  await page.getByTestId('remover-caio').click();
  await expect(contas(page)).toContainText(/não deu para conferir/i);
  await page.getByTestId('confirmar').click();
  await expect.poll(() => v.ativos).toEqual(['ana', 'bia']);
});

for (const falha of [false, true])
  test(`G22: sair no /admin com contas abertas${falha ? ', e a leitura falha' : ''}: avisa e não impede`, async ({
    page,
  }) => {
    const { m, v } = await abrir(page, 'bia');
    await abrirSairDaViagem(page);
    if (falha) m.regra(LER_GASTOS, SEM_REDE, 'resposta', 99);
    await page.getByTestId('sair-viagem').click();
    if (falha) await expect(contas(page)).toContainText(/não deu para conferir/i);
    else {
      await expect(contas(page)).toContainText(/você deve £5,00 a Ana/i);
      await expect(contas(page)).toContainText(/£7,42 a Caio/i);
    }
    await page.getByTestId('confirmar').click();
    await expect.poll(() => v.ativos).toEqual(['ana', 'caio']);
  });
