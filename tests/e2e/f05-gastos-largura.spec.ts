import type { Page } from '@playwright/test';
import { J } from './f10-apoio';
import { abrirDetalhe, abrirGastos, folhaGasto, linha, novoGasto, preencher, salvar, type Gastos } from './f05-apoio';
import { alturasDosControles, conferirDentroDaTela, type ViagemSim } from './f14-tela-apoio';
import type { MundoF10 } from './f10-apoio';
import { alcancavel } from './f16-apoio';
import { contrastes, contrastesForaDaBarra } from './f16-contraste';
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

const aumentar = (page: Page, letra: number) =>
  page.evaluate((f) => {
    const raiz = document.documentElement;
    raiz.style.setProperty('font-size', `${parseFloat(getComputedStyle(raiz).fontSize) * f}px`, 'important');
  }, letra / 100);

/** Textos cortados ou por cima de outros, dentro das partes; e os que saem da tela. */
const problemas = (page: Page, partes: string) =>
  page.evaluate((partes) => {
    const ruins = new Set<string>();
    /** O pedaço que se vê: o que está rolado para trás do pé da folha não cobre nada. */
    const visto = (r: DOMRect, e: Element) => {
      let [topo, base] = [r.top, r.bottom];
      for (let p: Element | null = e; p && p !== document.body; p = p.parentElement) {
        if (!/auto|scroll/.test(getComputedStyle(p).overflowY) || p.scrollHeight <= p.clientHeight) continue;
        const c = p.getBoundingClientRect();
        [topo, base] = [Math.max(topo, c.top), Math.min(base, c.bottom)];
      }
      return new DOMRect(r.left, topo, r.width, Math.max(0, base - topo));
    };
    for (const parte of document.querySelectorAll<HTMLElement>(partes)) {
      if (parte.getClientRects().length === 0) continue;
      const onde = parte.dataset.testid ?? parte.tagName;
      const textos: { o: string; r: DOMRect; no: Node }[] = [];
      const passo = document.createTreeWalker(parte, NodeFilter.SHOW_TEXT);
      while (passo.nextNode()) {
        const no = passo.currentNode;
        const e = no.parentElement!;
        const o = no.textContent!.trim().slice(0, 30);
        if (!o || e.closest('.so-leitor, svg, option')) continue;
        const f = document.createRange();
        f.selectNodeContents(no);
        for (const r of f.getClientRects()) if (r.width > 1) textos.push({ o, r: visto(r, e), no });
        for (let p: Element | null = e; p && parte.contains(p); p = p.parentElement)
          if (/hidden|clip/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1)
            ruins.add(`${onde}: "${o}" cortado`);
      }
      for (const [i, a] of textos.entries()) {
        if (a.r.left < -0.5 || a.r.right > innerWidth + 0.5) ruins.add(`${onde}: "${a.o}" fora da tela`);
        for (const b of textos.slice(i + 1)) {
          if (a.no === b.no) continue;
          const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
          const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          if (x > 1 && y > 1) ruins.add(`${onde}: "${a.o}" sobre "${b.o}"`);
        }
      }
    }
    return [...ruins];
  }, partes);

/** Contraste do que se vê: a linha rolada para trás do pé da folha não conta. */
async function contraste(page: Page, onde: string) {
  const area = await page.evaluate(() => {
    const d = document.querySelector('dialog[open]');
    const a = [...(d?.querySelectorAll('*') ?? [])].find(
      (e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1,
    );
    if (!a) return null;
    const { top, bottom } = a.getBoundingClientRect();
    const donos = [...a.querySelectorAll<HTMLElement>('[data-testid]')].map((e) => e.dataset.testid!);
    return { top, bottom, donos };
  });
  const naFolha = (await page.locator('dialog[open]').count()) > 0;
  const medidas = (await (naFolha ? contrastes : contrastesForaDaBarra)(page)).filter(
    (x) => !area?.donos.includes(x.dono) || (x.y >= area.top - 0.5 && x.fim <= area.bottom + 0.5),
  );
  expect(medidas.length, onde).toBeGreaterThan(3);
  expect
    .soft(
      medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`),
      onde,
    )
    .toEqual([]);
}
async function conferir(page: Page, onde: string, partes: string) {
  await esperarParada(page);
  await conferirDentroDaTela(page, onde);
  expect.soft(await problemas(page, partes), onde).toEqual([]);
  expect
    .soft(
      (await alturasDosControles(page)).filter((a) => a.altura < 43.99),
      `44 px: ${onde}`,
    )
    .toEqual([]);
  await contraste(page, onde);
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
  }
