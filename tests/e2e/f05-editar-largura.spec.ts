import { J } from './f10-apoio';
import {
  abrirDetalhe,
  abrirEdicaoGasto,
  abrirGastos,
  avisoSemNome,
  conflitoComDuda,
  detalhe,
  type Gastos,
  PEDIDO_DO_TOTAL,
  pedidoDoTotal,
  perguntarRestaurar,
  reler,
  salvar,
  textoSemNome,
} from './f05-apoio';
import { semCamada } from './f05-acertos-apoio';
import { aumentar, comecoEFimAoRolar, conferir } from './f05-largura-apoio';
import type { MundoF10 } from './f10-apoio';
import type { ViagemSim } from './f14-tela-apoio';
import { alcancavel } from './f16-apoio';
import { expect, test } from './helpers';

// F05, PR 3, G24, G26, G27 e G29 em 393 px (iphone-pro) e 440 px (iphone-pro-max), nos dois temas, com a letra em 100% e 125%,
// 20 membros, nomes longos e valores no limite: sem corte, sobreposição nem rolagem lateral. API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'as larguras do iPhone');
});

const NOME = 'Maria Fernanda de Albuquerque Cavalcanti de Souza Figueiredo';
const LONGA = 'Jantar inventado no restaurante do farol velho da praia grande, com sobremesa, oito'.slice(0, 80);
const MAX = 99_999_999;

/** 20 membros; um gasto digitado com histórico cheio, um excluído com ele, e dois de que a Ana foi tirada. */
function cheia(g: Gastos, v: ViagemSim, m: MundoF10) {
  m.pessoas.get('bia')!.nome = NOME;
  for (let i = 0; i < 18; i++)
    v.ativos.push(m.pessoa(`${String(i).padStart(2, '0')} ${NOME}`.slice(0, 60), `p${i}`).id);
  const digitado = { moeda: 'BRL', valor: MAX, total: MAX, informado: true } as const;
  for (const id of ['g1', 'x1']) {
    g.por(v, { id, descricao: 'W'.repeat(80), ...digitado, pagador: 'bia' });
    g.editar(id, 'bia', { descricao: LONGA, dia: J(13), pagador: 'ana', pessoas: ['ana', 'bia'] });
    g.editar(id, 'bia', { valor: MAX - 1, total: MAX - 1, pessoas: v.ativos });
    g.excluir(id, 'bia');
    if (id === 'g1') g.restaurar(id, 'bia');
  }
  g.por(v, { id: 't1', descricao: LONGA, criadoPor: 'bia', pagador: 'bia', total: MAX, pessoas: ['ana'] });
  g.por(v, { id: 't2', descricao: 'W'.repeat(80), criadoPor: 'bia', total: MAX, pessoas: ['bia'] });
  g.editar('t1', 'bia', { pessoas: ['bia'] });
  g.editar('t2', 'bia', { pagador: 'bia' });
}

for (const tema of ['light', 'dark'] as const)
  for (const letra of [100, 125]) {
    const nome = `tema ${tema === 'light' ? 'claro' : 'escuro'}, letra em ${letra}%`;
    const folha = (id: string) => `[data-testid="${id}"]`;

    test(`G24 e G26: ${nome}: a folha de edição, o total de antes e o conflito inteiros, com Salvar à vista`, async ({
      page,
    }, info) => {
      expect(page.viewportSize()!.width, 'largura do perfil').toBe(info.project.name === 'iphone-pro' ? 393 : 440);
      await page.emulateMedia({ colorScheme: tema });
      const { g } = await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await abrirEdicaoGasto(page, 'g1');
      await conferir(page, `edição, ${nome}`, folha('dialogo-gasto'));
      await page.getByTestId('gasto-valor').fill('999999,97');
      await expect(page.getByTestId('gasto-total-antes')).toBeVisible();
      await conferir(page, `total de antes, ${nome}`, folha('dialogo-gasto'));
      // G40: em 15/06 há cotação (em 13/06, do gasto, não): a frase e o valor de antes juntos, com o total por preencher.
      await page.getByTestId('gasto-total').fill('999999,99');
      await page.getByTestId('gasto-dia').fill(J(15));
      await expect(pedidoDoTotal(page)).toHaveText(PEDIDO_DO_TOTAL);
      await expect(page.getByTestId('gasto-total-antes')).toBeVisible();
      await pedidoDoTotal(page).evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await expect(pedidoDoTotal(page)).toBeInViewport({ ratio: 1 });
      await conferir(page, `pedido do total, ${nome}`, folha('dialogo-gasto'));
      await page.getByTestId('gasto-total').fill('999999,99');
      g.editar('g1', 'bia', { descricao: 'W'.repeat(80) });
      await salvar(page).click();
      await expect(page.getByTestId('gasto-conflito')).toBeVisible();
      await page.getByTestId('gasto-conflito').scrollIntoViewIfNeeded();
      await conferir(page, `conflito, ${nome}`, folha('dialogo-gasto'));
      await alcancavel(salvar(page), 'Salvar');
      await page.getByTestId('gasto-pessoa-p17').evaluate((e) => (e.closest('label') ?? e).scrollIntoView());
      await alcancavel(salvar(page), 'Salvar, com a folha rolada');
    });

    test(`P516, G24 e G26: ${nome}: a edição com o conflito e o "sem cotação" juntos, inteira, com Salvar à vista`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      const { g } = await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await abrirEdicaoGasto(page, 'g1');
      // O gasto é de 13/06, sem cotação no servidor simulado.
      await page.getByTestId('gasto-valor').fill('999999,97');
      const sem = page.getByTestId('gasto-sem-cotacao');
      await expect(sem).toBeVisible();
      await page.getByTestId('gasto-total').fill('999999,99');
      g.editar('g1', 'bia', { descricao: 'W'.repeat(80) });
      await salvar(page).click();
      const conflito = page.getByTestId('gasto-conflito');
      await expect(conflito).toContainText('mudou');
      await expect(sem, 'os dois juntos').toBeVisible();
      for (const [onde, alvo] of [
        ['conflito', conflito],
        ['sem cotação', sem],
      ] as const) {
        await alvo.evaluate((e) => e.scrollIntoView({ block: 'center' }));
        await conferir(page, `${onde}, os dois juntos, ${nome}`, folha('dialogo-gasto'));
        await alcancavel(salvar(page), `Salvar, ${onde}`);
      }
    });

    test(`P524: ${nome}: o aviso de quem falta na lista, com a falha antes, e "Tentar de novo", inteiros, com o conflito e Salvar à vista`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      const x = await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await abrirEdicaoGasto(page, 'g1');
      await page.getByTestId('gasto-descricao').fill('W'.repeat(80));
      await conflitoComDuda(page, x, 'pagador');
      await expect(avisoSemNome(page)).toHaveText(textoSemNome(true));
      // Como no P522: o aviso pode ficar mais alto que a área visível, conforme a fonte; o botão e a linha, não.
      await comecoEFimAoRolar(avisoSemNome(page), 'aviso');
      await conferir(page, `aviso, ${nome}`, folha('dialogo-gasto'));
      for (const [onde, alvo] of [
        ['Tentar de novo', reler(page)],
        ['quem falta, na divisão', page.getByTestId('gasto-pessoa-duda')],
      ] as const) {
        await alvo.evaluate((e) => (e.closest('label') ?? e).scrollIntoView({ block: 'center' }));
        await expect(alvo, onde).toBeInViewport({ ratio: 1 });
        await conferir(page, `${onde}, ${nome}`, folha('dialogo-gasto'));
        await alcancavel(salvar(page), `Salvar, ${onde}`);
        if (onde === 'Tentar de novo') await alcancavel(alvo, onde);
      }
    });

    test(`G27 e G29: ${nome}: o histórico, o excluído, a pergunta e as linhas de quem foi tirado, inteiros`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await page.getByTestId('gasto-tirado-t2').scrollIntoViewIfNeeded();
      await conferir(page, `tirados, ${nome}`, '[data-testid^="gasto-tirado-"], [data-testid="gasto-g1"]');
      await abrirDetalhe(page, 'g1');
      await expect(page.getByTestId('versao-1')).toBeAttached();
      await conferir(page, `detalhe, ${nome}`, folha('detalhe-gasto'));
      await page.getByTestId('versao-1').evaluate((e) => e.scrollIntoView({ block: 'end' }));
      await conferir(page, `histórico no fim, ${nome}`, folha('detalhe-gasto'));
      await expect(detalhe(page)).toBeVisible();
      await page.getByTestId('fechar-folha').click();
      await semCamada(page);
      await perguntarRestaurar(page, 'x1');
      await conferir(page, `restaurar, ${nome}`, '[role="alertdialog"]');
      for (const b of ['cancelar', 'confirmar']) await alcancavel(page.getByTestId(b), b);
    });
  }
