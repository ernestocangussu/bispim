import { abrirDias, D, VISITAR } from './f10-apoio';
import { expect, test } from './helpers';
import { FORMULARIOS, simularViagemLugar } from './f16-viagem-lugar-apoio';

// F16, PR 3c, D18 (P259): os botões "Tirar" da lista de dias de uma viagem longa, no /admin, com 8 px entre as linhas.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'as larguras são explícitas, no motor do computador');
});

for (const largura of [393, 899, 1280])
  for (const onde of ['formulário do lugar', 'folha de dias'] as const)
    test(`D18: ${largura} px, ${onde}: 8 px ou mais entre os botões "Tirar"`, async ({ page }) => {
      await page.setViewportSize({ width: largura, height: 900 });
      await simularViagemLugar(page, { longa: true });
      await page.goto(FORMULARIOS.lugar.caminho);
      if (onde === 'folha de dias') await abrirDias(page, 'farol', VISITAR);
      else await FORMULARIOS.lugar.abrir(page);
      for (const n of [8, 9, 10, 11]) {
        await page.getByTestId('lugar-novo-dia').fill(D(n));
        await page.getByTestId('acrescentar-dia').click();
      }
      const botoes = page.locator('[data-testid^="tirar-dia-"]');
      await expect(botoes).toHaveCount(4);
      const caixas = await botoes.evaluateAll((es) =>
        es.map((e) => e.getBoundingClientRect()).map((r) => ({ topo: r.top, base: r.bottom })),
      );
      for (let i = 1; i < caixas.length; i++)
        expect(caixas[i]!.topo - caixas[i - 1]!.base, `entre a linha ${i} e a ${i + 1}`).toBeGreaterThanOrEqual(7.99);
    });
