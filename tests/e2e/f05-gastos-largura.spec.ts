import { J } from './f10-apoio';
import {
  abrirDetalhe,
  abrirGastos,
  folhaGasto,
  linha,
  novoGasto,
  PEDIDO_DO_TOTAL,
  pedidoDoTotal,
  preencher,
  salvar,
  type Gastos,
  avisoSaiu,
  erroDoGasto,
  mudarMembros,
} from './f05-apoio';
import type { ViagemSim } from './f14-tela-apoio';
import { aumentar, comecoEFimAoRolar, conferir } from './f05-largura-apoio';
import type { MundoF10 } from './f10-apoio';
import { alcancavel } from './f16-apoio';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F05, PR 1, G14 e B8: a aba Gastos em 393 px (iphone-pro) e 440 px (iphone-pro-max), nos temas claro e escuro, com a letra
// em 100% e 125%. As cinco abas, medidas uma a uma no tema claro: f10-iphone-largura.spec.ts (C17). API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'as larguras do iPhone');
});

const ABAS = ['roteiro', 'reservas', 'lugares', 'gastos', 'grupo'] as const;
const NOME = 'Maria Fernanda de Albuquerque Cavalcanti de Souza Figueiredo';
const DESCRICAO = 'Jantar inventado no restaurante do farol velho da praia grande, com sobremesa, oito'.slice(0, 80);

/** 20 membros de nome longo e um gasto de cada jeito, com valores no limite. */
function cheia(g: Gastos, v: ViagemSim, m: MundoF10) {
  m.pessoas.get('bia')!.nome = NOME;
  for (let i = 0; i < 18; i++)
    v.ativos.push(m.pessoa(`${String(i).padStart(2, '0')} ${NOME}`.slice(0, 60), `p${i}`).id);
  const max = 99_999_999;
  g.por(v, { id: 'max', descricao: DESCRICAO, total: max, pagador: 'bia' });
  g.por(v, {
    id: 'cambio',
    descricao: 'W'.repeat(80),
    moeda: 'BRL',
    valor: max,
    total: 13_671_706,
    taxaDia: J(11),
    pagador: 'bia',
  });
  g.por(v, { id: 'informado', moeda: 'EUR', valor: max, total: max, informado: true, pessoas: ['bia'] });
  g.por(v, { id: 'meu', moeda: 'BRL', moedaTotal: 'BRL', total: max, pessoas: ['ana'] });
  g.por(v, { id: 'fora', descricao: DESCRICAO, dia: J(13) });
  g.excluir('fora', 'bia');
}

for (const tema of ['light', 'dark'] as const)
  for (const letra of [100, 125]) {
    const nome = `tema ${tema === 'light' ? 'claro' : 'escuro'}, letra em ${letra}%`;

    test(`G14: ${nome}: as cinco abas inteiras, com 44 px ou mais, e a lista com valores e nomes no limite`, async ({
      page,
    }, info) => {
      const { width, height } = page.viewportSize()!;
      expect(width, 'largura do perfil').toBe(info.project.name === 'iphone-pro' ? 393 : 440);
      await page.emulateMedia({ colorScheme: tema });
      await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await esperarParada(page);
      const abas = await page.locator('[data-testid^="aba-"]').evaluateAll((es) =>
        es.map((e) => {
          const r = e.getBoundingClientRect();
          const f = document.createRange();
          f.selectNodeContents(e);
          const passo = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
          const textos: DOMRect[] = [];
          while (passo.nextNode()) {
            f.selectNodeContents(passo.currentNode);
            textos.push(...[...f.getClientRects()].filter((x) => x.width > 1));
          }
          return {
            id: (e as HTMLElement).dataset.testid,
            caixa: [r.left, r.right, r.top, r.bottom] as const,
            linhas: new Set(textos.map((x) => Math.round(x.top))).size,
            dentro: textos.every((x) => x.left >= r.left - 0.5 && x.right <= r.right + 0.5),
          };
        }),
      );
      expect(abas.map((a) => a.id)).toEqual(ABAS.map((a) => `aba-${a}`));
      for (const [i, a] of abas.entries()) {
        const [e, d, t, b] = a.caixa;
        const onde = JSON.stringify(a);
        expect(Math.min(d - e, b - t), onde).toBeGreaterThanOrEqual(43.99);
        expect([a.linhas, a.dentro], onde).toEqual([1, true]);
        expect(e >= 0 && d <= width && b <= height, onde).toBe(true);
        if (i > 0) expect(e, onde).toBeGreaterThanOrEqual(abas[i - 1]!.caixa[1] - 0.5);
        await alcancavel(page.getByTestId(a.id!), onde);
      }
      await page.getByTestId('gastos-excluidos').getByText('Excluídos (1)').click();
      await expect(linha(page, 'fora')).toBeVisible();
      await conferir(page, `lista, ${nome}`, '[data-testid^="gasto-"]');
    });

    test(`B8: ${nome}: 20 membros de nome longo: a folha rola, e Salvar continua à vista`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema });
      await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await novoGasto(page);
      await preencher(page, '999999,99', DESCRICAO);
      await page.getByTestId('gasto-moeda-EUR').click();
      await expect(page.getByTestId('gasto-convertido')).toContainText('£');
      await conferir(page, `folha, ${nome}`, '[data-testid="dialogo-gasto"]');
      await alcancavel(salvar(page), 'Salvar, com a folha no alto');
      await expect(page.locator('[data-testid^="gasto-pessoa-"]')).toHaveCount(20);
      for (const alvo of ['gasto-pessoa-p17', 'gasto-dia']) {
        await page.getByTestId(alvo).evaluate((e) => (e.closest('label') ?? e).scrollIntoView({ block: 'center' }));
        await expect(page.getByTestId(alvo)).toBeInViewport();
        await alcancavel(salvar(page), `Salvar, com ${alvo} à vista`);
        await alcancavel(page.getByTestId('gasto-quem-ve'), 'quem vê');
      }
      await conferir(page, `folha rolada, ${nome}`, '[data-testid="dialogo-gasto"]');
      // G40: a frase à vista, antes de preencher o total.
      await page.getByTestId('gasto-digitar-total').click();
      await page.getByTestId('gasto-total').fill('999999,99');
      await page.getByTestId('gasto-valor').fill('999999,98');
      await expect(pedidoDoTotal(page)).toHaveText(PEDIDO_DO_TOTAL);
      await pedidoDoTotal(page).evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await expect(pedidoDoTotal(page)).toBeInViewport({ ratio: 1 });
      await conferir(page, `pedido do total, ${nome}`, '[data-testid="dialogo-gasto"]');
      await alcancavel(salvar(page), 'Salvar, com a frase do total à vista');
      await expect(folhaGasto(page)).toBeVisible();
    });

    test(`G14: ${nome}: o detalhe do gasto com 20 pessoas e a confirmação de excluir`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema });
      await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await abrirDetalhe(page, 'cambio');
      await conferir(page, `detalhe, ${nome}`, '[data-testid="detalhe-gasto"]');
      await alcancavel(page.getByTestId('excluir-gasto'), 'excluir');
      await page.getByTestId('excluir-gasto').click();
      await expect(page.getByTestId('confirmar')).toBeVisible();
      await conferir(page, `confirmação, ${nome}`, '[role="alertdialog"]');
      for (const b of ['cancelar', 'confirmar']) await alcancavel(page.getByTestId(b), b);
    });

    test(`G44, P516: ${nome}: três pessoas de nome longo saíram: o aviso, do começo ao fim ao rolar; os dois erros e os nomes marcados, inteiros`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      const { v } = await abrirGastos(page, { mais: cheia });
      await aumentar(page, letra);
      await novoGasto(page);
      await preencher(page, '999999,99', DESCRICAO);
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
        // P522: com três nomes longos a 125%, o aviso pode ser mais alto que a área visível, conforme a fonte.
        const soAoRolar = onde === 'quem saiu';
        if (soAoRolar) await comecoEFimAoRolar(alvo, onde);
        await alvo.evaluate((e) => (e.closest('label') ?? e).scrollIntoView({ block: 'center' }));
        if (!soAoRolar) await expect(alvo, onde).toBeInViewport({ ratio: 1 });
        await conferir(page, `${onde}, ${nome}`, '[data-testid="dialogo-gasto"]');
        await alcancavel(salvar(page), `Salvar, ${onde}`);
      }
    });
  }
