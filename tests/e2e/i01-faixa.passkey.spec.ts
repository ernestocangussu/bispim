import { expect, test } from './helpers';
import { conferirFaixa, ESTADOS, TEM_SERVIDOR_TESTE } from './i01-apoio';

// I01, C8 com a área segura do iPhone emulada. Só o Chromium tem esse comando; por isso o arquivo é .passkey,
// que é o projeto do Chromium.

const TELAS = [
  { nome: 'iPhone Pro', width: 393, height: 852 },
  { nome: 'iPhone Pro Max', width: 440, height: 956 },
];
const TOPO = 59;
const BASE = 34;

test.use({ serviceWorkers: 'block' });
test.skip(!TEM_SERVIDOR_TESTE, 'com BASE_URL o servidor da 8788 não sobe');

for (const tela of TELAS)
  for (const estado of ESTADOS)
    test(`C8: ${tela.nome}, ${estado.nome}: a faixa fica fora da área segura e não cobre controle`, async ({
      page,
    }) => {
      await page.setViewportSize(tela);
      const cdp = await page.context().newCDPSession(page);
      const areaSegura = (insets: Record<'top' | 'bottom' | 'left' | 'right', number>) =>
        cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets } as never);
      await areaSegura({ top: TOPO, bottom: BASE, left: 0, right: 0 });
      await estado.abrir(page);
      const topo = await page.evaluate(() => {
        const d = document.createElement('div');
        d.style.paddingTop = 'env(safe-area-inset-top)';
        document.body.append(d);
        const v = getComputedStyle(d).paddingTop;
        d.remove();
        return v;
      });
      expect(topo, 'a emulação da área segura chegou ao CSS').toBe(`${TOPO}px`);
      const b = (await page.getByTestId('faixa-teste').boundingBox())!;
      expect(b.y, 'topo da faixa').toBeGreaterThanOrEqual(TOPO);
      expect(b.y + b.height, 'base da faixa').toBeLessThanOrEqual(tela.height - BASE);
      await conferirFaixa(page, estado.controles);

      // Deitado: a Dynamic Island fica de lado.
      await page.setViewportSize({ width: tela.height, height: tela.width });
      await areaSegura({ top: 0, bottom: 21, left: TOPO, right: TOPO });
      await conferirFaixa(page, estado.controles);
    });
