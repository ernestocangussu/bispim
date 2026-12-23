import type { Page } from '@playwright/test';
import { abrirIphone, IPHONE } from './f10-apoio';
import { esperarLeitura, voltarALista } from './f16-navegar';
import { expect, test } from './helpers';

// F12, C11, no iPhone: a viagem abre no Roteiro, como antes. No computador: f12-roteiro.spec.ts.

test.use({ serviceWorkers: 'block' });
test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name === 'desktop', 'a tela do iPhone; a do computador está em f12-roteiro.spec.ts');
});

const ABAS = ['roteiro', 'reservas', 'lugares', 'grupo'] as const;
async function naAba(page: Page, aba: (typeof ABAS)[number]) {
  await expect(page).toHaveURL(new RegExp(`${IPHONE}${aba === 'roteiro' ? '' : `/${aba}`}$`));
  for (const a of ABAS)
    if (a === aba) await expect(page.getByTestId(`aba-${a}`)).toHaveAttribute('aria-current', 'page');
    else await expect(page.getByTestId(`aba-${a}`)).not.toHaveAttribute('aria-current', /./);
  if (aba === 'roteiro') await expect(page.getByTestId('roteiro')).toBeVisible();
  else await expect(page.getByTestId('roteiro').filter({ visible: true })).toHaveCount(0);
  await esperarLeitura(page);
}

test('C11: iPhone: pela lista, por link direto e recarregando, abre no Roteiro; voltar e avançar entre as abas mostram a certa', async ({
  page,
}) => {
  await abrirIphone(page);
  await naAba(page, 'roteiro');
  await page.reload();
  await naAba(page, 'roteiro');
  await voltarALista(page);
  await page.getByTestId('viagem-v1').click();
  await naAba(page, 'roteiro');
  for (const aba of ABAS.slice(1)) {
    await page.getByTestId(`aba-${aba}`).click();
    await naAba(page, aba);
  }
  for (const aba of ['lugares', 'reservas', 'roteiro'] as const) {
    await page.goBack();
    await naAba(page, aba);
  }
  for (const aba of ABAS.slice(1)) {
    await page.goForward();
    await naAba(page, aba);
  }
});
