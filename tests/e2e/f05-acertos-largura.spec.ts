import type { Gastos } from './f05-apoio';
import { abrirGastos } from './f05-apoio';
import { abrirDesfazer, abrirMarcar, acerto, meuSaldo, par, perguntar } from './f05-acertos-apoio';
import { aumentar, conferir } from './f05-largura-apoio';
import type { MundoF10 } from './f10-apoio';
import { painel, type ViagemSim } from './f14-tela-apoio';
import { alcancavel } from './f16-apoio';
import { abrirMembro, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F05, PR 2, G16, G18, G20 e G22 em 393 px (iphone-pro) e 440 px (iphone-pro-max), nos dois temas, com a letra em 100% e
// 125%, nomes de 60 letras e valores no limite: sem corte, sobreposição nem rolagem lateral. API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'as larguras do iPhone');
});

const NOME = 'Maria Fernanda de Albuquerque Cavalcanti de Souza Figueiredo'.slice(0, 60);
const MAX = 99_999_999;

/** Bia deve o máximo à Ana e algo ao Caio; a Ana deve o máximo ao Caio; quem saiu deve à Ana. Um acerto de cada jeito. */
function cheia(g: Gastos, v: ViagemSim, m: MundoF10) {
  m.pessoas.get('bia')!.nome = NOME;
  v.ativos.push(m.pessoa('W'.repeat(60), 'caio').id);
  m.pessoa(`Ex ${NOME}`.slice(0, 60), 'ex');
  g.por(v, { id: 'g1', descricao: 'W'.repeat(80), total: MAX, pessoas: ['bia'] });
  g.por(v, { id: 'g2', criadoPor: 'caio', pagador: 'caio', total: MAX, pessoas: ['ana'] });
  g.por(v, { id: 'g3', total: MAX, pessoas: ['ex'] });
  g.por(v, { id: 'g4', criadoPor: 'caio', pagador: 'caio', total: MAX, pessoas: ['bia'] });
  g.por(v, { id: 'g5', total: MAX, pessoas: ['bia'] });
  g.porAcerto(v, { id: 'vale', valor: MAX });
  g.porAcerto(v, { id: 'desfeito', valor: MAX });
  g.desfazer('desfeito', 'bia');
}

for (const tema of ['light', 'dark'] as const)
  for (const letra of [100, 125]) {
    const nome = `tema ${tema === 'light' ? 'claro' : 'escuro'}, letra em ${letra}%`;
    const folha = (id: string) => `[data-testid="${id}"]`;

    test(`G16 e G18: ${nome}: os saldos, o par, a folha e a pergunta inteiros`, async ({ page }, info) => {
      expect(page.viewportSize()!.width, 'largura do perfil').toBe(info.project.name === 'iphone-pro' ? 393 : 440);
      await page.emulateMedia({ colorScheme: tema });
      await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await expect(meuSaldo(page)).toContainText('£999.999,99');
      await expect(par(page, 'ex')).toContainText('saiu');
      await conferir(page, `saldos, ${nome}`, `${folha('meu-saldo')}, [data-testid^="acerto-"]`);
      await par(page, 'bia').click();
      await expect(page.getByTestId('detalhe-par')).toBeVisible();
      await conferir(page, `par, ${nome}`, folha('detalhe-par'));
      await alcancavel(page.getByTestId('marcar-pago-bia'), 'marcar como pago');
      await page.getByTestId('fechar-folha').click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await abrirMarcar(page, 'bia');
      await page.getByTestId('acerto-valor').fill('');
      await page.getByTestId('salvar-acerto').click();
      await expect(page.getByTestId('erro-acerto-valor')).toBeVisible();
      await conferir(page, `folha, ${nome}`, folha('dialogo-acerto'));
      await alcancavel(page.getByTestId('salvar-acerto'), 'salvar');
      await perguntar(page, '999999,99');
      await conferir(page, `pergunta, ${nome}`, '[role="alertdialog"]');
      for (const b of ['cancelar', 'confirmar']) await alcancavel(page.getByTestId(b), b);
    });

    test(`G20 e G22: ${nome}: o acerto, desfazer e remover com contas abertas, inteiros`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema });
      await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await acerto(page, 'vale').click();
      await expect(page.getByTestId('detalhe-acerto')).toBeVisible();
      await conferir(page, `acerto, ${nome}`, folha('detalhe-acerto'));
      await page.getByTestId('fechar-folha').click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await abrirDesfazer(page, 'vale');
      await conferir(page, `desfazer, ${nome}`, '[role="alertdialog"]');
      await page.getByTestId('cancelar').click();
      await expect(painel(page)).toHaveCount(0);
      if (await page.getByTestId('fechar-folha').isVisible()) await page.getByTestId('fechar-folha').click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await abrirMembro(page, 'bia');
      await page.getByTestId('remover-bia').click();
      await expect(page.getByTestId('contas-ao-sair')).toContainText('£999.999,99');
      await esperarParada(page);
      await conferir(page, `remover, ${nome}`, '[role="alertdialog"]');
      for (const b of ['cancelar', 'confirmar']) await alcancavel(page.getByTestId(b), b);
    });
  }
