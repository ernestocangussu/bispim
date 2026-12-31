import type { Page } from '@playwright/test';
import { aumentar } from './f05-largura-apoio';
import { conferirDentroDaTela } from './f14-tela-apoio';
import { comAnexos, pagina, paginaDesenhada, visor } from './f16-anexos-apoio';
import { descoberto } from './f16-apoio';
import { contrastes } from './f16-contraste';
import { expect, test } from './helpers';
import { paginasIncompletas, pdfComPaginaPerdida, pdfDe } from './i14-pdf-apoio';

// I14, PR 2 (K5): os dois avisos do PDF, em 393 e 440 px (iphone-pro e iphone-pro-max), com letra padrão e a 125%, no claro e
// no escuro. Quando cada um aparece: i14-pdf.spec.ts.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

/** O aviso `id`, um só, cabe na tela, não é cortado nem coberto e tem contraste. */
async function legivel(page: Page, id: string, onde: string): Promise<void> {
  const aviso = visor(page).getByTestId(id);
  await expect(aviso).toHaveCount(1);
  await aviso.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await conferirDentroDaTela(page, onde);
  await descoberto(aviso, onde);
  const cortado = await aviso.evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]);
  expect(Math.max(...cortado), `${onde}: cortado`).toBeLessThanOrEqual(1);
  const medidas = (await contrastes(page)).filter((x) => x.dono === id);
  expect(medidas.length, `${onde}: contraste medido`).toBeGreaterThan(0);
  expect(medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio}`)).toEqual([]);
}

for (const tema of ['light', 'dark'] as const)
  for (const letra of [100, 125]) {
    const como = `${tema === 'light' ? 'claro' : 'escuro'}, letra a ${letra}%`;
    test(`K5: os avisos do PDF, ${como}: inteiros, com contraste, e o de baixo não cobre nenhuma folha`, async ({
      page,
    }, info) => {
      test.skip(info.project.name === 'desktop', 'só no iPhone');
      await page.emulateMedia({ colorScheme: tema });
      const { botao } = await comAnexos(page, {
        'falta.pdf': pdfDe([], ['jp2'], []),
        'perdida.pdf': pdfComPaginaPerdida(),
      });
      await page.route('**/wasm/*', (r) => r.abort());
      if (letra !== 100) await aumentar(page, letra);
      await botao('falta.pdf').click();
      await paginaDesenhada(page, 1);
      await pagina(page, 2).scrollIntoViewIfNeeded();
      await legivel(page, 'pagina-incompleta', `${como}, falta uma parte`);
      expect(await paginasIncompletas(page)).toEqual([2]);

      await page.getByTestId('fechar-visor').click();
      await expect(visor(page)).toHaveCount(0);
      await botao('perdida.pdf').click();
      await paginaDesenhada(page, 1);
      await pagina(page, 3).scrollIntoViewIfNeeded();
      await legivel(page, 'pagina-sem-imagem', `${como}, não deu para mostrar`);
    });
  }
