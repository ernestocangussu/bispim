import type { Page } from '@playwright/test';
import { abrir, cena, circulo, digitarNovo, type MundoF19 } from './f19-apoio';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { alcancavel } from './f16-apoio';
import { contrastes } from './f16-contraste';
import { abrirBarra, esperarLeitura, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F19, PR 2, C25: a barra lateral com o item Checklist em 899 px (atrás de um botão), 900 e 1280 px, nos dois temas, e a
// seção nas mesmas larguras. Só no `desktop`, com as medidas explícitas. API simulada.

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
