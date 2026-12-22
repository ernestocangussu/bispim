import { abrirIphone, barra, cartao, IPHONE_LUGARES, J } from './f10-apoio';
import { conferirDentroDaTela } from './f14-tela-apoio';
import { alcancavel, rolagem } from './f16-apoio';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F10, C17: as quatro abas do iPhone com 393 px (iphone-pro) e 440 px (iphone-pro-max), com a letra em 100% e em 125%:
// nada cortado nem sobreposto, 44 px ou mais, e a barra não cobre o último lugar (C41 da F16). API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a barra de abas é medida nas larguras do iPhone');
});

const ABAS = ['roteiro', 'reservas', 'lugares', 'grupo'] as const;

for (const letra of [100, 125])
  test(`C17: letra em ${letra}%: as quatro abas inteiras, sem sobrepor, com 44 px ou mais, seja qual for a aberta`, async ({
    page,
  }, info) => {
    const { width, height } = page.viewportSize()!;
    expect(width, 'largura do perfil').toBe(info.project.name === 'iphone-pro' ? 393 : 440);
    await abrirIphone(page, {
      caminho: IPHONE_LUGARES,
      mais: (m, v) => {
        for (let i = 0; i < 15; i++)
          m.lugar(v, m.pessoas.get('ana')!, {
            id: `l${i}`,
            nome: `Lugar ${i}`,
            mapsLink: barra(`0xd${i}:0x2`),
            dias: [J(23)],
          });
      },
    });
    await page.evaluate((f) => {
      const raiz = document.documentElement;
      const px = parseFloat(getComputedStyle(raiz).fontSize) * f;
      raiz.style.setProperty('font-size', `${px}px`, 'important');
    }, letra / 100);
    for (const aberta of ABAS) {
      await page.getByTestId(`aba-${aberta}`).click();
      await expect(page.getByTestId(`aba-${aberta}`)).toHaveAttribute('aria-current', 'page');
      await esperarLeitura(page);
      await esperarParada(page);
      const medidas = await page.locator('[data-testid^="aba-"]').evaluateAll((es) =>
        es.map((e) => {
          const c = e.getBoundingClientRect();
          const passo = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
          const textos: DOMRect[] = [];
          let cortado = false;
          while (passo.nextNode()) {
            if (!passo.currentNode.textContent!.trim()) continue;
            const f = document.createRange();
            f.selectNodeContents(passo.currentNode);
            for (const r of f.getClientRects()) if (r.width > 1) textos.push(r);
            // Reticências e recorte: o texto pede mais largura do que a caixa dele mostra.
            for (let p = passo.currentNode.parentElement; p && e.contains(p); p = p.parentElement)
              if (getComputedStyle(p).overflowX !== 'visible' && p.scrollWidth > p.clientWidth + 1) cortado = true;
          }
          return {
            id: (e as HTMLElement).dataset.testid,
            largura: c.width,
            altura: c.height,
            caixa: [c.left, c.right, c.top, c.bottom],
            texto: [
              Math.min(...textos.map((r) => r.left)),
              Math.max(...textos.map((r) => r.right)),
              Math.min(...textos.map((r) => r.top)),
              Math.max(...textos.map((r) => r.bottom)),
            ],
            linhas: new Set(textos.map((r) => Math.round(r.top))).size,
            cortado,
          };
        }),
      );
      expect(medidas.map((x) => x.id)).toEqual(ABAS.map((a) => `aba-${a}`));
      for (const [i, x] of medidas.entries()) {
        const onde = `${x.id}, com ${aberta} aberta: ${JSON.stringify(x)}`;
        expect(Math.min(x.largura, x.altura), `44 px: ${onde}`).toBeGreaterThanOrEqual(43.99);
        expect(x.cortado, `texto cortado: ${onde}`).toBe(false);
        expect(x.linhas, `uma linha: ${onde}`).toBe(1);
        const [[e, d, t, b], [te, td, tt, tb]] = [
          x.caixa as [number, number, number, number],
          x.texto as [number, number, number, number],
        ];
        expect(te >= e - 0.5 && td <= d + 0.5 && tt >= t - 0.5 && tb <= b + 0.5, `texto dentro da aba: ${onde}`).toBe(
          true,
        );
        expect(e >= 0 && d <= width && b <= height, `na tela: ${onde}`).toBe(true);
        const antes = medidas[i - 1];
        if (antes) expect(e, `sem sobrepor a anterior: ${onde}`).toBeGreaterThanOrEqual(antes.caixa[1]! - 0.5);
        await alcancavel(page.getByTestId(x.id!), onde);
      }
      await conferirDentroDaTela(page, aberta);
    }
    // No fim da página, o último lugar fica inteiro acima da barra, no Roteiro e em Lugares.
    for (const a of ['roteiro', 'lugares'] as const) {
      await page.getByTestId(`aba-${a}`).click();
      const ultimo = cartao(page, 'l14', J(23));
      await expect(ultimo).toBeAttached();
      await rolagem(page, Infinity);
      const [u, b] = [(await ultimo.boundingBox())!, (await page.getByTestId('aba-lugares').boundingBox())!];
      expect(u.y + u.height, `${a}: fim do último lugar`).toBeLessThanOrEqual(b.y);
    }
  });
