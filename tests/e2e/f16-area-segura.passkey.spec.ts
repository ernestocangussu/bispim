import { NOVOS } from './f16-estados';
import { expect, test } from './helpers';
import { extremos } from './i01-apoio';

// F16, C10: nas telas e camadas novas, nada entra na área segura do iPhone. Só o Chromium emula a área
// segura. As telas que já existiam: f14-area-segura.passkey.spec.ts e f15-recuperacao.passkey.spec.ts. API simulada.

test.use({ serviceWorkers: 'block' });

const [TOPO, BASE] = [59, 34];

for (const tela of [
  { nome: 'iPhone Pro', width: 393, height: 852 },
  { nome: 'iPhone Pro Max', width: 440, height: 956 },
])
  for (const estado of NOVOS)
    test(`C10: ${tela.nome}: ${estado.nome}: nada entra na área segura`, async ({ page }) => {
      const insets = { top: TOPO, bottom: BASE, left: 0, right: 0 };
      const cdp = await page.context().newCDPSession(page);
      await page.setViewportSize({ width: tela.width, height: tela.height });
      await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets } as never);
      await estado.abrir(page);
      const inicio = await extremos(page, 0);
      const fim = await extremos(page, 1);
      expect.soft(inicio.topo, 'topo').toBeGreaterThanOrEqual(TOPO);
      expect.soft(fim.base, 'base').toBeLessThanOrEqual(tela.height - BASE);
      expect.soft(inicio.esquerda, 'esquerda').toBeGreaterThanOrEqual(0);
      expect.soft(inicio.direita, 'direita').toBeLessThanOrEqual(tela.width);
    });
