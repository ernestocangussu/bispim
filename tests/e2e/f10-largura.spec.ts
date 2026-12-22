import {
  abrirDias,
  abrirLugares,
  barra,
  campoLink,
  cartao,
  D,
  ENDERECO,
  ESTADOS_F10,
  semCamada,
  VISITAR,
} from './f10-apoio';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { contrastes } from './f16-contraste';
import { abrirBarra } from './f16-navegar';
import { expect, test } from './helpers';

// F10, C13: Lugares no computador com 899 px (a barra lateral fica atrás de um botão) e com 900 px, nos dois temas. As
// mesmas telas nas larguras de cada perfil, com a letra grande: estados "F10" de f16-estados.ts, em f16-visual.spec.ts.

test.use({ serviceWorkers: 'block', viewport: { width: 899, height: 1400 } });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'a seção Lugares, no PR 1, só existe no computador');
});

for (const tema of ['light', 'dark'] as const)
  for (const estado of ESTADOS_F10)
    test(`C13: 899 px, tema ${tema === 'light' ? 'claro' : 'escuro'}: ${estado.nome}: contraste, 44 px e nada fora da tela`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      await estado.abrir(page);
      const medidas = await contrastes(page);
      expect(medidas.length).toBeGreaterThanOrEqual(3);
      expect(medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`)).toEqual(
        [],
      );
      expect((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);
      await conferirDentroDaTela(page, estado.nome);
    });

for (const largura of [899, 900])
  test(`C13: ${largura} px: chegar a Lugares pela barra, adicionar e escolher os dias`, async ({ page }) => {
    await page.setViewportSize({ width: largura, height: 800 });
    const { m } = await abrirLugares(page, { caminho: '/admin/viagens/v1' });
    await expect(page.getByTestId('titulo-viagem')).toBeVisible();
    await expect(page.getByTestId('trocar-viagem')).toBeVisible({ visible: largura < 900 });
    await abrirBarra(page);
    await page.getByTestId('aba-lugares').click();
    await expect(page).toHaveURL(new RegExp(`${ENDERECO}$`));
    await semCamada(page);
    await page.getByTestId('novo-lugar').click();
    await campoLink(page).fill(barra('0xe8:0x1', 'Mirante'));
    await page.getByTestId('salvar-lugar').click();
    await expect.poll(() => m.lugares.length).toBe(4);
    await page.getByTestId('cancelar-lugar').click();
    await abrirDias(page, 'farol', VISITAR);
    await page.getByTestId(`dia-opcao-${D(8)}`).check();
    await page.getByTestId('salvar-dias').click();
    await expect(cartao(page, 'farol', D(8))).toBeVisible();
  });
