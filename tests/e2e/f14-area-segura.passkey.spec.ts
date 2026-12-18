import { ESTADOS_F14 } from './f14-estados';
import { expect, test } from './helpers';
import { extremos } from './i01-apoio';

// F14, C17: com a área segura do iPhone emulada (só o Chromium emula), nada das telas novas entra nela, em pé e deitado.
// A API é simulada (f14-estados.ts); o mesmo percurso em WebKit mede os 44 px (f14-layout.spec.ts).

test.use({ serviceWorkers: 'block' });

const [TOPO, BASE] = [59, 34];

for (const tela of [
  { nome: 'iPhone Pro', width: 393, height: 852 },
  { nome: 'iPhone Pro Max', width: 440, height: 956 },
])
  for (const estado of ESTADOS_F14)
    test(`C17: ${tela.nome}, ${estado.nome}: nada entra na área segura, em pé e deitado`, async ({ page }) => {
      const cdp = await page.context().newCDPSession(page);
      const girar = async (width: number, height: number, insets: Record<string, number>) => {
        await page.setViewportSize({ width, height });
        await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets } as never);
      };
      await girar(tela.width, tela.height, { top: TOPO, bottom: BASE, left: 0, right: 0 });
      await estado.abrir(page);
      expect((await extremos(page, 0)).topo, 'topo').toBeGreaterThanOrEqual(TOPO);
      expect((await extremos(page, 1)).base, 'base').toBeLessThanOrEqual(tela.height - BASE);
      expect((await extremos(page, 0)).direita, 'direita em pé').toBeLessThanOrEqual(tela.width);

      await girar(tela.height, tela.width, { top: 0, bottom: 21, left: TOPO, right: TOPO });
      const e = await extremos(page, 0);
      expect(e.esquerda, 'esquerda deitado').toBeGreaterThanOrEqual(TOPO);
      expect(e.direita, 'direita deitado').toBeLessThanOrEqual(tela.height - TOPO);
      expect((await extremos(page, 1)).base, 'base deitado').toBeLessThanOrEqual(tela.width - 21);
    });
