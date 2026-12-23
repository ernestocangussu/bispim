import { D } from './f10-apoio';
import { abrirRoteiro, alca, arrastar, descer, ESTADOS_F12, naOrdem, SEM_SECAO, subir } from './f12-apoio';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { contrastes } from './f16-contraste';
import { abrirBarra } from './f16-navegar';
import { expect, test } from './helpers';

// F12, C8: o Roteiro do computador com 899 px (a barra lateral fica atrás de um botão), nos dois temas. As mesmas telas nas
// larguras de cada perfil, com a letra grande: estados "F12" de f16-estados.ts, em f16-visual.spec.ts.

test.use({ serviceWorkers: 'block', viewport: { width: 899, height: 1600 } });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'mudar a ordem, no PR 1, só existe no computador');
});

for (const tema of ['light', 'dark'] as const)
  for (const estado of ESTADOS_F12)
    test(`C8: 899 px, tema ${tema === 'light' ? 'claro' : 'escuro'}: ${estado.nome}: contraste, 44 px e nada fora da tela`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      await estado.abrir(page);
      const medidas = await contrastes(page);
      expect(medidas.length).toBeGreaterThanOrEqual(10);
      expect(medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`)).toEqual(
        [],
      );
      expect((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);
      await conferirDentroDaTela(page, estado.nome);
    });

test('C8: 899 px: chegar ao Roteiro pela barra, arrastar e usar os botões', async ({ page }) => {
  const { m } = await abrirRoteiro(page, { caminho: `${SEM_SECAO}/grupo` });
  await expect(page.getByTestId('trocar-viagem')).toBeVisible();
  await abrirBarra(page);
  await page.getByTestId('aba-roteiro').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(alca(page, 'cafe', D(8))).toBeVisible();
  await arrastar(page, 'cafe', D(8), 'museu');
  await naOrdem(page, D(8), 'cafe museu jantar praca');
  await descer(page, 'cafe', D(8)).click();
  await naOrdem(page, D(8), 'museu cafe jantar praca');
  await subir(page, 'praca', D(8)).click();
  await naOrdem(page, D(8), 'museu cafe praca jantar');
  await expect.poll(() => m.ordens.v1?.[D(8)]).toEqual({ itens: ['museu', 'cafe', 'praca', 'jantar'], rev: 3 });
});
