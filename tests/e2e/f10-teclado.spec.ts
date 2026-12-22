import { abrirLugares, ate, barra, campoLink, caixa, D, percorrerNoTeclado, teclaTab } from './f10-apoio';
import { expect, test } from './helpers';

// F10, C13: Lugares só com o teclado no WebKit, o motor do Safari. No Chromium, com 1280 e 899 px: f10-teclado.passkey.spec.ts.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'a seção Lugares, no PR 1, só existe no computador');
});

test('C13: WebKit: adicionar, escolher os dias, renomear e excluir só com o teclado', async ({ page, browserName }) => {
  test.setTimeout(60_000);
  await percorrerNoTeclado(page, teclaTab(browserName));
});

test('C13: WebKit: com o Tab simples (o padrão do Safari no Mac, que pula links), dá para adicionar um lugar num dia', async ({
  page,
}) => {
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
