import { ESTADOS_F14 } from './f14-estados';
import { expect, test } from './helpers';
import { extremos } from './i01-apoio';

// F14, C17: com a área segura do iPhone emulada (só o Chromium emula), nada das telas novas entra nela.
// A API é simulada (f14-estados.ts); o mesmo percurso em WebKit mede os 44 px (f14-layout.spec.ts).

test.use({ serviceWorkers: 'block' });

const [TOPO, BASE] = [59, 34];

for (const tela of [
  { nome: 'iPhone Pro', width: 393, height: 852 },
  { nome: 'iPhone Pro Max', width: 440, height: 956 },
])
  for (const estado of ESTADOS_F14)
    test(`C17: ${tela.nome}, ${estado.nome}: nada entra na área segura`, async ({ page }) => {
      const cdp = await page.context().newCDPSession(page);
      const insets = { top: TOPO, bottom: BASE, left: 0, right: 0 };
      await page.setViewportSize({ width: tela.width, height: tela.height });
      await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets } as never);
      await estado.abrir(page);
      expect((await extremos(page, 0)).topo, 'topo').toBeGreaterThanOrEqual(TOPO);
      expect((await extremos(page, 1)).base, 'base').toBeLessThanOrEqual(tela.height - BASE);
      expect((await extremos(page, 0)).direita, 'direita').toBeLessThanOrEqual(tela.width);
    });
