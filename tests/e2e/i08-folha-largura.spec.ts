import { expect, test } from './helpers';
import { abrirConta, esperarParada } from './f16-navegar';
import {
  abrirReserva,
  altura,
  FOLHAS,
  folha,
  gravar,
  montar,
  naAlca,
  sumiu,
  topo,
  toqueFabricado,
  voltou,
} from './i08-apoio';

// I08, C12: o arrasto só existe abaixo de 600 px de largura. Larguras explícitas; toque fabricado, porque o WebKit do
// Playwright não gera toque real.

test.use({ serviceWorkers: 'block' });

for (const largura of [393, 440, 599])
  test(`C2: ${largura} px: arrastar a folha fecha`, async ({ page }) => {
    await page.setViewportSize({ width: largura, height: 852 });
    await montar(page);
    const alvo = await abrirReserva(page, 'r8');
    const h = await altura(alvo);
    await toqueFabricado(page, ...(await naAlca(alvo)), [12, h * 0.3, h * 0.5], 150);
    await sumiu(page);
  });

for (const largura of [600, 1280])
  test(`C12: ${largura} px: a folha não se arrasta`, async ({ page }) => {
    await page.setViewportSize({ width: largura, height: 852 });
    await montar(page);
    for (const f of FOLHAS) {
      const alvo = await f.abrir(page);
      const [t, h] = [await topo(alvo), await altura(alvo)];
      const gravado = await gravar(page);
      await toqueFabricado(page, ...(await naAlca(alvo)), [12, h * 0.3, h * 0.6], 0);
      await voltou(alvo, t, f.nome);
      expect(new Set((await gravado()).topos), `${f.nome}: parada o tempo todo`).toEqual(new Set([t]));
      await page.getByTestId(f.x).click();
      await sumiu(page);
    }
  });

test('C12: no computador (/admin), a folha da conta não se arrasta', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 852 });
  await montar(page, '/admin/viagens/praia');
  await abrirConta(page);
  await esperarParada(page);
  const t = await topo(folha(page));
  const gravado = await gravar(page);
  await toqueFabricado(page, ...(await naAlca(folha(page))), [12, 150, 300], 0);
  await voltou(folha(page), t);
  expect(new Set((await gravado()).topos)).toEqual(new Set([t]));
});
