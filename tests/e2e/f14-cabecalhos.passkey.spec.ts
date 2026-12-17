import { controleDaCsp, vigiarCsp } from './f14-apoio';
import { autenticadorVirtual, criarConta, expect, nomeUnico, sair, test } from './helpers';

test('C26: com a CSP, o service worker assume a página, e criar conta, recarregar, sair e entrar funcionam sem bloqueio', async ({
  page,
}) => {
  const violacoes = await vigiarCsp(page);
  await autenticadorVirtual(page);
  const nome = nomeUnico('Ana');
  await criarConta(page, nome);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await sair(page);
  await page.getByTestId('entrar').click();
  await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
  await controleDaCsp(page, violacoes);
});
