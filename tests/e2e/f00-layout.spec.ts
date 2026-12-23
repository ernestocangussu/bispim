import { expect, gerarConvite, test } from './helpers';

// C10 nos perfis de iPhone (WebKit). Limitação: no WebKit do Playwright env(safe-area-inset-*) vale 0,
// então aqui só dá para verificar a altura dos botões e se o CSS usa env(safe-area-inset-*).
// A verificação de sobreposição com a área segura emulada fica no projeto chromium-passkey.
// F02: campo-nome e criar-conta só aparecem com convite; por isso a tela abre com um link de convite.

test.describe('C10: layout no iPhone', () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name === 'desktop', 'C10 vale para os perfis de iPhone');
    await page.goto((await gerarConvite()).caminho);
    // Espera o fim da checagem de sessão: sem sessão, os botões aparecem.
    await expect(page.getByTestId('status')).toHaveText('Sem sessão');
    await expect(page.getByTestId('entrar')).toBeVisible();
  });

  test('C10: criar-conta e entrar têm pelo menos 44 px de altura', async ({ page }) => {
    for (const id of ['criar-conta', 'entrar']) {
      const b = await page.getByTestId(id).boundingBox();
      expect(b, id).not.toBeNull();
      expect(b!.height, id).toBeGreaterThanOrEqual(44);
    }
  });

  test('C10: todos os botões visíveis têm pelo menos 44 px de altura', async ({ page }) => {
    const alturas = await page
      .locator('button:visible, [role="button"]:visible, input[type="submit"]:visible')
      .evaluateAll((els) => els.map((e) => ({ t: e.textContent?.trim() ?? '', h: e.getBoundingClientRect().height })));
    expect(alturas.length).toBeGreaterThan(0);
    for (const a of alturas) expect(a.h, a.t).toBeGreaterThanOrEqual(44);
  });

  test('C10: o CSS usa env(safe-area-inset-top) e env(safe-area-inset-bottom)', async ({ page }) => {
    const css = await page.evaluate(() => {
      const partes: string[] = [];
      for (const folha of Array.from(document.styleSheets)) {
        try {
          for (const r of Array.from(folha.cssRules)) partes.push(r.cssText);
        } catch {
          /* folha de outra origem */
        }
      }
      document.querySelectorAll<HTMLElement>('[style]').forEach((e) => partes.push(e.getAttribute('style') ?? ''));
      return partes.join('\n');
    });
    expect(css).toMatch(/env\(\s*safe-area-inset-top/);
    expect(css).toMatch(/env\(\s*safe-area-inset-bottom/);
  });

  test('C10: elementos da tela ficam dentro da área visível', async ({ page }) => {
    const vp = page.viewportSize()!;
    for (const id of ['status', 'campo-nome', 'criar-conta', 'entrar']) {
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(b.y, id).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height, id).toBeLessThanOrEqual(vp.height);
      expect(b.x, id).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, id).toBeLessThanOrEqual(vp.width);
    }
  });
});

test('Tela / abre sem sessão em todos os perfis', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('status')).toHaveText('Sem sessão');
});
