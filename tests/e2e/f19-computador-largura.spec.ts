import type { Page } from '@playwright/test';
import { abrir, cena, circulo, digitarNovo, simularF19, type MundoF19 } from './f19-apoio';
import { LISTA } from './f03-tela-apoio';
import { conferir } from './f05-largura-apoio';
import { alturasDosControles, conferirDentroDaTela, SEM_REDE } from './f14-tela-apoio';
import { alcancavel } from './f16-apoio';
import { contrastes } from './f16-contraste';
import { abrirBarra, esperarLeitura, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F19, PR 2, C25: a barra lateral com o item Checklist em 899 px (atrás de um botão), 900 e 1280 px, nos dois temas, e a
// seção nas mesmas larguras. E o erro das reservas com "A resolver", na Visão geral (P620). Só no `desktop`, com as medidas explícitas. API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'o /admin é do computador');
});

const ABAS = ['geral', 'roteiro', 'reservas', 'lugares', 'checklist', 'gastos', 'grupo'].map((a) => `aba-${a}`);
const LONGO = 'Conferir o tamanho da mala de mão e o peso permitido '.repeat(3).slice(0, 119) + '!';

function cheia(m: MundoF19) {
  const { praia, ana } = cena(m);
  for (let i = 0; i < 16; i++) praia.ativos.push(m.pessoa(`${String.fromCharCode(68 + i)}uda`, `p${i}`).id);
  m.porItem(praia, ana, 'longo', 'cada', { texto: LONGO });
  m.porItem(praia, ana, 'corrido', 'cada', { texto: 'w'.repeat(120), marcas: ['ana'] });
  m.porItem(praia, ana, 'glongo', 'grupo', { texto: LONGO, marcas: ['bia'] });
}
const ruins = (ms: Awaited<ReturnType<typeof contrastes>>) =>
  ms.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`);

/** Cada item da barra: inteiro, em uma linha, com 44 px e sem encostar no seguinte. */
async function conferirBarra(page: Page, onde: string) {
  await esperarParada(page);
  const medidas = await page.locator('[data-testid^="aba-"]').evaluateAll((es) =>
    es.map((e) => {
      const r = e.getBoundingClientRect();
      const f = document.createRange();
      f.selectNodeContents(e);
      const t = [...f.getClientRects()].filter((x) => x.width > 1);
      const cortes = [e, ...e.querySelectorAll('*')].filter(
        (x) => x instanceof HTMLElement && getComputedStyle(x).overflowX !== 'visible' && x.scrollWidth > x.clientWidth,
      );
      return {
        id: (e as HTMLElement).dataset.testid,
        topo: r.top,
        fim: r.bottom,
        altura: r.height,
        dentro: t.every((x) => x.left >= r.left - 0.5 && x.right <= r.right + 0.5 && x.bottom <= r.bottom + 0.5),
        cortes: cortes.length,
      };
    }),
  );
  expect(medidas.map((x) => x.id)).toEqual(ABAS);
  for (const [i, x] of medidas.entries()) {
    expect(x.altura, `${onde}, ${x.id}: altura`).toBeGreaterThanOrEqual(43.99);
    expect(x.dentro, `${onde}, ${x.id}: o texto dentro do item`).toBe(true);
    expect(x.cortes, `${onde}, ${x.id}: texto cortado`).toBe(0);
    if (i) expect(x.topo, `${onde}, ${x.id}: não cobre o de cima`).toBeGreaterThanOrEqual(medidas[i - 1]!.fim - 0.5);
  }
  for (const id of ABAS) await alcancavel(page.getByTestId(id), `${onde}, ${id}`);
}

for (const width of [899, 900, 1280])
  for (const tema of ['light', 'dark'] as const)
    test(`C25: ${width} px, tema ${tema === 'light' ? 'claro' : 'escuro'}: os sete itens da barra inteiros e ao alcance; a seção e o campo novo cabem, com 44 px e contraste`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: tema });
      await abrir(page, cheia, '/admin/viagens/praia/checklist');
      await esperarLeitura(page);
      const onde = `${width} px`;
      await conferirDentroDaTela(page, onde);
      await digitarNovo(page, 'cada', 'a'.repeat(121));
      await page.getByTestId('salvar-novo-cada').click();
      await expect(page.getByTestId('erro-novo-cada')).toContainText('120');
      await conferirDentroDaTela(page, `${onde}, campo novo`);
      expect((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);
      const ms = await contrastes(page);
      expect(ms.length).toBeGreaterThan(10);
      expect(ruins(ms)).toEqual([]);
      for (const id of ['longo', 'corrido', 'glongo']) {
        await circulo(page, id).scrollIntoViewIfNeeded();
        await alcancavel(page.getByTestId(`opcoes-item-${id}`), `${onde}, "···" de ${id}`);
      }
      await page.getByTestId('fechar-novo-cada').click();
      await page.getByTestId('confirmar').click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await abrirBarra(page);
      await conferirBarra(page, onde);
    });

for (const width of [900, 1280])
  for (const tema of ['light', 'dark'] as const)
    test(`C24 (P620): ${width} px, tema ${tema === 'light' ? 'claro' : 'escuro'}: o erro das reservas e "A resolver" empilhados ${width === 900 ? 'abaixo' : 'ao lado'} da capa, sem cortar nem sobrepor`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: tema });
      const m = await simularF19(page);
      m.regra(LISTA, SEM_REDE, 'resposta', 99);
      await page.goto('/admin/viagens/praia');
      await expect(page.getByTestId('carregar-geral')).toBeVisible();
      await expect(page.getByTestId('checklist-a-resolver')).toContainText('Faltam 2 para você e 1 do grupo');
      await esperarLeitura(page);
      await esperarParada(page);
      // O cartão do erro: a maior caixa em volta do botão que não inclui a capa nem "A resolver".
      const { capa, erro, resolver } = await page.evaluate(() => {
        const de = (id: string) => document.querySelector(`[data-testid="${id}"]`)!;
        const [capa, resolver] = [de('capa-viagem'), de('a-resolver')];
        let cartao = de('carregar-geral');
        while (!cartao.parentElement!.contains(capa) && !cartao.parentElement!.contains(resolver))
          cartao = cartao.parentElement!;
        const caixa = (e: Element) => {
          const { left, right, top, bottom } = e.getBoundingClientRect();
          const cortado = e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1;
          return { left, right, top, bottom, cortado };
        };
        return { capa: caixa(capa), erro: caixa(cartao), resolver: caixa(resolver) };
      });
      for (const [nome, x] of Object.entries({ erro, resolver })) {
        // A 900 px a Visão geral tem uma coluna só, com ou sem erro: os dois ficam abaixo da capa.
        if (width === 900) expect(x.top, `${nome}: abaixo da capa`).toBeGreaterThanOrEqual(capa.bottom);
        else {
          expect(x.left, `${nome}: à direita da capa`).toBeGreaterThanOrEqual(capa.right);
          expect(x.top, `${nome}: ao lado da capa, e não abaixo`).toBeLessThan(capa.bottom);
        }
        expect(x.right, `${nome}: na tela`).toBeLessThanOrEqual(width);
        expect(x.cortado, `${nome}: conteúdo cortado`).toBe(false);
      }
      expect(Math.abs(erro.left - resolver.left), 'na mesma coluna').toBeLessThan(1);
      const [cima, baixo] = erro.top < resolver.top ? [erro, resolver] : [resolver, erro];
      expect(baixo.top, 'um não cobre o outro').toBeGreaterThanOrEqual(cima.bottom);
      await conferir(page, `${width} px`, '[data-testid="secao-geral"]');
      await alcancavel(page.getByTestId('carregar-geral'), 'tentar de novo');
      await alcancavel(page.getByTestId('checklist-a-resolver'), 'linha do checklist');
    });

test('Medida: o texto só para o leitor de tela não conta, mesmo por cima do círculo verde; o que se vê, com contraste ruim, conta', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await abrir(page, cheia, '/admin/viagens/praia/checklist');
  await esperarLeitura(page);
  // No Linux, a fonte deixa a caixa do "feito por" sobre o círculo, com o centro fora dele. Aqui, a posição é forçada.
  const forcados = await page.evaluate(() => {
    let n = 0;
    for (const e of document.querySelectorAll<HTMLElement>('.so-leitor')) {
      const circulo = e.closest('.marcar')?.querySelector('.circulo')?.getBoundingClientRect();
      if (!circulo || !e.textContent.startsWith('feito por')) continue;
      const r = e.getBoundingClientRect();
      e.style.translate = `${circulo.left + 2 - r.left}px ${circulo.top + 3 - r.top}px`;
      n++;
    }
    // Controles, todos com contraste ruim: três que se veem (solto, com um recorte que só tira a borda e numa caixa de 1 px
    // que o deixa vazar) e um que não se vê.
    const claro = 'position:fixed;left:700px;z-index:9;background:#fff;color:#ddd;font-size:16px;';
    for (const [texto, estilo] of [
      ['ruim solto', 'top:20px'],
      ['ruim com recorte parcial', 'top:50px;clip-path:inset(5%)'],
      ['ruim em caixa de 1 px', 'top:80px;width:1px;height:1px;white-space:nowrap;overflow:visible'],
      ['oculto em caixa de 1 px', 'top:110px;width:1px;height:1px;white-space:nowrap;overflow:hidden'],
    ] as const) {
      const p = document.createElement('p');
      p.textContent = texto;
      p.style.cssText = claro + estilo;
      document.body.append(p);
    }
    return n;
  });
  expect(forcados, 'há "feito por" na tela').toBeGreaterThan(0);
  const ms = await contrastes(page);
  expect(ruins(ms).map((x) => x.split(':')[0])).toEqual([
    'ruim solto',
    'ruim com recorte parcial',
    'ruim em caixa de 1 px',
  ]);
  expect(ms.filter((x) => x.o.startsWith('feito por') || x.o.startsWith('oculto'))).toEqual([]);
});
