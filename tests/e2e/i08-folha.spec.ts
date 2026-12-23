import type { Page } from '@playwright/test';
import { larguraDaAlca } from './f16-apoio';
import { expect, test } from './helpers';
import {
  abrirReserva,
  altura,
  caixaDe,
  estado,
  FOLHAS,
  gravar,
  montar,
  naAlca,
  sumiu,
  topo,
  toqueFabricado,
  ultima,
  voltou,
} from './i08-apoio';

// I08 no iphone-pro (WebKit, o motor do iPhone) e no desktop (Chromium). O Playwright não gera toque real no WebKit: aqui o
// toque é fabricado, nos dois, e só prova que o gesto responde e fecha. O toque real, e o fundo que não rola, estão em i08-folha.passkey.spec.ts, no Chromium.

test.use({ serviceWorkers: 'block', viewport: { width: 393, height: 852 } });

test('C1, C2: arrastar para baixo move a folha e fecha', async ({ page }) => {
  await montar(page);
  const alvo = await abrirReserva(page, 'r8');
  const [t, h] = [await topo(alvo), await altura(alvo)];
  const gravado = await gravar(page);
  await toqueFabricado(page, ...(await naAlca(alvo)), [12, h * 0.2, h * 0.4, h * 0.45], 150);
  await sumiu(page);
  expect((await gravado()).topos.filter((y) => y > t + h * 0.2 - 10).length, 'acompanhou').toBeGreaterThan(2);
  await expect
    .poll(() => estado(page))
    .toMatchObject({
      endereco: '/viagens/praia/reservas',
      foco: 'abrir-reserva-r8',
    });
});

test('C3: soltar antes devolve a folha ao lugar', async ({ page }) => {
  await montar(page);
  const alvo = await abrirReserva(page, 'r8');
  const t = await topo(alvo);
  const gravado = await gravar(page);
  await toqueFabricado(page, ...(await naAlca(alvo)), [12, 50, 100], 150);
  await voltou(alvo, t);
  expect(Math.max(...(await gravado()).topos) - t, 'acompanhou').toBeGreaterThan(80);
});

// ---------------------------------------------------------------------------------------------------------------------
test.describe('C9: saída com animação', () => {
  const X = (page: Page, x: string) => page.getByTestId(x).click();
  const CASOS = [
    ...FOLHAS.map((f) => ({ f, como: 'X', fechar: X })),
    { f: FOLHAS[0], como: 'Esc', fechar: (page: Page) => page.keyboard.press('Escape') },
    { f: FOLHAS[0], como: 'tocar fora', fechar: (page: Page) => page.mouse.click(150, 40) },
  ];
  for (const { f, como, fechar } of CASOS)
    test(`C9: ${f.nome}: ${como} faz a folha descer, em até 0,3 s, antes de sumir`, async ({ page }) => {
      await montar(page);
      const alvo = await f.abrir(page);
      const [t, h] = [await topo(alvo), await altura(alvo)];
      const gravado = await gravar(page);
      await fechar(page, f.x);
      await sumiu(page);
      const g = await gravado();
      const { duracoes } = g;
      const { percurso, viveu, duracao } = ultima(g);
      expect(percurso.filter((y) => y > t + 2 && y < t + h).length, 'momentos descendo').toBeGreaterThan(1);
      expect(Math.max(...percurso), 'desce quase toda').toBeGreaterThan(t + h * 0.6);
      expect(duracoes.length, 'há animação').toBeGreaterThan(0);
      expect(Math.max(...duracoes), 'duração').toBeLessThanOrEqual(300);
      expect(viveu, 'só some no fim da animação').toBeGreaterThanOrEqual(duracao);
      await expect.poll(async () => (await estado(page)).foco).toBe(f.foco);
    });

  for (const como of ['X', 'Esc'] as const)
    test(`C9: ${como} duas vezes durante a saída fecha uma só: não volta mais uma tela`, async ({ page }) => {
      await montar(page, '/viagens/praia/grupo');
      await page.getByTestId('aba-reservas').click();
      await expect(page).toHaveURL(/\/reservas$/);
      const alvo = await abrirReserva(page, 'r8');
      if (como === 'X')
        await alvo.getByTestId('fechar-detalhe').evaluate((b: HTMLElement) => {
          b.click();
          setTimeout(() => b.click(), 50);
        });
      else {
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
      }
      await sumiu(page);
      // Dá tempo a um segundo voltar atrasado.
      await page.waitForTimeout(500);
      await expect(page).toHaveURL(/\/viagens\/praia\/reservas$/);
      await expect(page.getByTestId('aba-reservas')).toHaveAttribute('aria-current', 'page');
    });
});

test('C10: com "Reduzir movimento", X fecha sem animação', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await montar(page);
  const alvo = await abrirReserva(page, 'r8');
  const t = await topo(alvo);
  const gravado = await gravar(page);
  await page.getByTestId('fechar-detalhe').click();
  await sumiu(page);
  const { topos, duracoes } = await gravado();
  expect(topos.filter((y) => Math.abs(y - t) > 1)).toEqual([]);
  expect(duracoes).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------------
for (const f of FOLHAS)
  test(`C11: ${f.nome}: alça de 36 × 5 px, no meio, que não é controle; o X tem 44 px`, async ({ page }) => {
    await montar(page);
    const alvo = await f.abrir(page);
    // Pelos pixels, com 1 px de folga das pontas arredondadas.
    const largura = await larguraDaAlca(alvo);
    expect(largura).toBeGreaterThanOrEqual(35);
    expect(largura).toBeLessThanOrEqual(37);
    const alca = await caixaDe(alvo).evaluate((e) => {
      const s = getComputedStyle(e, '::before');
      const r = e.getBoundingClientRect();
      const em = document.elementFromPoint(r.left + r.width / 2, r.top + 9)!;
      return {
        tamanho: [s.width, s.height],
        controle: !!em.closest('button, a, input, [role="button"], [role="slider"], [tabindex="0"]'),
      };
    });
    expect(alca).toEqual({ tamanho: ['36px', '5px'], controle: false });
    const x = (await alvo.getByTestId(f.x).boundingBox())!;
    expect(Math.min(x.width, x.height)).toBeGreaterThanOrEqual(44);
    await expect(alvo.getByTestId(f.x)).toHaveAccessibleName(/fechar/i);
  });
