import { J } from './f10-apoio';
import { abrirAlternadoNoIphone, ALTERNADA, doDia, naOrdem, NOMES_ALTERNADOS } from './f12-apoio';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { contrastesForaDaBarra } from './f16-contraste';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F12, P2-4: o Roteiro do iPhone com lugares entre as reservas e nomes longos, em 393 px (iphone-pro) e 440 px
// (iphone-pro-max), com a letra em 100% e 125%, nos dois temas: a ordem lida é a da tela, e nada sai dela nem se sobrepõe.
// Texto cortado: estado "F12: iPhone" em f16-visual.spec.ts. API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'medido nas larguras do iPhone');
});

for (const tema of ['light', 'dark'] as const)
  for (const letra of [100, 125])
    test(`P2-4: tema ${tema === 'light' ? 'claro' : 'escuro'}, letra em ${letra}%: lida na ordem da tela, sem sobrepor, dentro da tela, com contraste e 44 px`, async ({
      page,
    }, info) => {
      const { width } = page.viewportSize()!;
      expect(width, 'largura do perfil').toBe(info.project.name === 'iphone-pro' ? 393 : 440);
      await page.emulateMedia({ colorScheme: tema });
      // Tela alta: o que no aparelho aparece rolando também é medido.
      await page.setViewportSize({ width, height: 2000 });
      await abrirAlternadoNoIphone(page);
      await page.evaluate((f) => {
        const raiz = document.documentElement;
        raiz.style.setProperty('font-size', `${parseFloat(getComputedStyle(raiz).fontSize) * f}px`, 'important');
      }, letra / 100);
      await esperarParada(page);
      const dia = doDia(page, J(15));

      // No documento, a ordem esperada; na tela, cada item começa depois do fim do anterior.
      await naOrdem(page, J(15), ALTERNADA);
      const caixas = await dia.locator('[data-testid^="reserva-"], [data-testid^="lugar-"]').evaluateAll((es) =>
        es.map((e) => {
          const r = e.getBoundingClientRect();
          return { id: (e as HTMLElement).dataset.testid, topo: r.top, fim: r.bottom, esq: r.left, dir: r.right };
        }),
      );
      for (const [i, x] of caixas.entries()) {
        expect(x.esq >= 0 && x.dir <= width, `na largura: ${JSON.stringify(x)}`).toBe(true);
        if (i > 0)
          expect(x.topo, `${x.id} depois de ${caixas[i - 1]!.id}`).toBeGreaterThanOrEqual(caixas[i - 1]!.fim - 0.5);
      }
      // O que o leitor de tela recebe: cada nome uma vez, na mesma ordem.
      const lido = await dia.ariaSnapshot();
      const onde = NOMES_ALTERNADOS.map((n) => lido.indexOf(n));
      expect(onde, lido).not.toContain(-1);
      expect(onde, lido).toEqual([...onde].sort((a, b) => a - b));

      await conferirDentroDaTela(page, 'Roteiro');
      expect((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);
      const medidas = await contrastesForaDaBarra(page);
      expect(medidas.length).toBeGreaterThanOrEqual(10);
      expect(medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`)).toEqual(
        [],
      );
    });
