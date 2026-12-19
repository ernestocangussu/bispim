import type { Page } from '@playwright/test';
import { expect, test } from './helpers';
import { ESTADOS_F14 } from './f14-estados';
import { alturasDosControles, conferirDentroDaTela, simularF14 } from './f14-tela-apoio';
import { abrirConta } from './f16-navegar';

// F14, C17 (iPhone): botões com 44 px e nada fora da tela, em cada estado das telas novas.
// No WebKit do Playwright env(safe-area-inset-*) vale 0: a área segura emulada fica em f14-area-segura.passkey.spec.ts.

test.use({ serviceWorkers: 'block' });

/** Tudo o que tem data-testid e é texto não é cortado nem passa da caixa. */
async function textoCortado(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid]')]
      .filter((e) => e.tagName !== 'INPUT' && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.dataset.testid!),
  );
}

test.describe('C17: medidas das telas novas', () => {
  for (const estado of ESTADOS_F14) {
    test(`C17: ${estado.nome}: botões com 44 px, nada fora da tela nem cortado`, async ({ page }, info) => {
      test.skip(info.project.name === 'desktop', 'as medidas de toque valem para os perfis de iPhone');
      await estado.abrir(page);
      const alturas = await alturasDosControles(page);
      expect(alturas.length).toBeGreaterThan(0);
      const baixos = alturas.filter((a) => a.altura < 44).map((a) => `${a.id} (${a.altura.toFixed(1)} px)`);
      expect(baixos, 'controles com menos de 44 px').toEqual([]);
      await conferirDentroDaTela(page, estado.nome);
      expect(await textoCortado(page), 'texto cortado').toEqual([]);
    });
  }

  test('C17: no iPhone, o CSS da aplicação usa as áreas seguras de cima e de baixo', async ({ page }, info) => {
    test.skip(info.project.name === 'desktop', 'vale para os perfis de iPhone');
    await ESTADOS_F14[0]!.abrir(page);
    const css = await page.evaluate(() =>
      [...document.styleSheets]
        .flatMap((f) => {
          try {
            return [...f.cssRules].map((r) => r.cssText);
          } catch {
            return [];
          }
        })
        .join('\n'),
    );
    expect(css).toMatch(/env\(\s*safe-area-inset-top/);
    expect(css).toMatch(/env\(\s*safe-area-inset-bottom/);
  });

  test('C17: com o teclado do iPhone aberto no campo de nome, o botão de salvar continua acessível por rolagem', async ({
    page,
  }, info) => {
    test.skip(info.project.name === 'desktop', 'vale para os perfis de iPhone');
    await simularF14(page, (m) => m.entrarComo(m.pessoa('Ana')));
    await page.goto('/');
    await abrirConta(page);
    await page.getByTestId('editar-meu-nome').click();
    await page.getByTestId('salvar-meu-nome').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('salvar-meu-nome')).toBeInViewport({ ratio: 1 });
  });
});
