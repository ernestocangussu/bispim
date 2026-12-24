import { abrirLugares, ate, barra, campoLink, caixa, D, percorrerNoTeclado } from './f10-apoio';
import { expect, test } from './helpers';

// F10, C13: Lugares só com o teclado, com 1280 px e com 899 px (barra lateral atrás de um botão), no Chromium. API
// simulada (o nome .passkey só escolhe o projeto do Chromium).

test.use({ serviceWorkers: 'block' });

for (const largura of [1280, 899])
  test.describe(`${largura} px`, () => {
    test.use({ viewport: { width: largura, height: 800 } });
    test(`C13: ${largura} px: adicionar, escolher os dias, renomear e excluir só com o teclado`, async ({ page }) => {
      test.setTimeout(60_000);
      await percorrerNoTeclado(page, 'Tab');
    });
  });

test('C13: com o Tab, dá para adicionar um lugar num dia', async ({ page }) => {
  const { m } = await abrirLugares(page);
  await ate(page, 'novo-lugar');
  await page.keyboard.press('Enter');
  await expect(campoLink(page)).toBeFocused();
  await page.keyboard.insertText(barra('0xf8:0x1', 'Mirante'));
  await ate(page, `dia-opcao-${D(8)}`);
  await page.keyboard.press('Space');
  await expect(caixa(page.getByTestId('form-lugar'), D(8))).toBeChecked();
  await ate(page, 'salvar-lugar');
  await page.keyboard.press('Enter');
  await expect.poll(() => m.lugares.find((l) => l.nome === 'Mirante')?.dias).toEqual([D(8)]);
});
