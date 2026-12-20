import type { Page } from '@playwright/test';
import { simularF03 } from './f03-tela-apoio';
import { recuperacaoSimulada } from './f16-apoio';
import { abrirConta, abrirMembro, esperarParada, fecharCamada } from './f16-navegar';
import { expect, test } from './helpers';

// P126 (F16, Visual): "Reduzir transparência" deixa fundo sólido, e "Reduzir movimento" tira a animação. No Chromium,
// porque só ele emula prefers-reduced-transparency. API simulada. No iPhone, a conferência é à mão (esclarecimento 7).

test.use({ serviceWorkers: 'block', viewport: { width: 393, height: 852 } });

async function montar(page: Page, preferencias: { name: string; value: string }[]) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', { features: preferencias });
  await simularF03(page, (m) => {
    const ana = m.pessoa('Ana', 'ana');
    const bia = m.pessoa('Bia', 'bia');
    const v = m.viagem({ id: 'v1', nome: 'Praia', criador: ana, outros: [bia] });
    for (let i = 1; i <= 12; i++)
      m.reserva(v, ana, {
        id: `r${i}`,
        titulo: `Passeio ${i}`,
        tipo: 'evento',
        inicio: { local: '2027-01-12T10:00', fuso: 'America/Sao_Paulo' },
      });
    m.entrarComo(ana);
  });
  await recuperacaoSimulada(page, true);
  await page.goto('/viagens/v1/reservas');
  await expect(page.getByTestId('reserva-r1')).toBeVisible();
}

/** Elementos à vista com vidro: desfoque do que está atrás, no próprio elemento ou nos pseudoelementos. */
const comVidro = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((e) => e.getClientRects().length > 0)
      .flatMap((e) =>
        ['', '::before', '::after', '::backdrop'].flatMap((p) => {
          const c = getComputedStyle(e, p || undefined);
          if (p && p !== '::backdrop' && c.content === 'none') return [];
          if (p === '::backdrop' && !(e instanceof HTMLDialogElement && e.open)) return [];
          return c.backdropFilter && c.backdropFilter !== 'none' ? [`${e.dataset.testid ?? e.tagName}${p}`] : [];
        }),
      ),
  );
/** Opacidade do fundo do controle, somada à dos ancestrais até a camada que flutua sobre a página (fixa ou `dialog`). */
const opacidadeDoFundo = (page: Page, id: string) =>
  page.getByTestId(id).evaluate((e) => {
    const g = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
    let passa = 1;
    for (let p: Element | null = e; p; p = p.parentElement) {
      g.clearRect(0, 0, 1, 1);
      g.fillStyle = getComputedStyle(p).backgroundColor;
      g.fillRect(0, 0, 1, 1);
      const a = g.getImageData(0, 0, 1, 1).data[3]!;
      passa *= 1 - a / 255;
      if (p instanceof HTMLDialogElement || ['fixed', 'sticky'].includes(getComputedStyle(p).position)) break;
    }
    return 1 - passa;
  });

async function percorrer(page: Page, medir: (onde: string) => Promise<void>) {
  await esperarParada(page);
  await medir('Reservas');
  // 2c: a contagem sobre a capa e a faixa de dias.
  await page.getByTestId('aba-roteiro').click();
  await expect(page.getByTestId('contagem')).toBeVisible();
  await esperarParada(page);
  await medir('Roteiro');
  await page.getByTestId('trocar-viagem').click();
  await expect(page.getByTestId('folha')).toBeVisible();
  await esperarParada(page);
  await medir('Suas viagens');
  await fecharCamada(page);
  await abrirMembro(page, 'bia');
  await esperarParada(page);
  await medir('menu');
}

test('P126: "Reduzir transparência": nenhum vidro no topo, na barra, nas folhas e no menu, e fundo sólido; sem ela, há vidro', async ({
  page,
}) => {
  await montar(page, [{ name: 'prefers-reduced-transparency', value: 'reduce' }]);
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches)).toBe(true);
  await percorrer(page, async (onde) => {
    expect(await comVidro(page), onde).toEqual([]);
    for (const id of ['trocar-viagem', 'abrir-conta', 'aba-grupo'])
      expect(await opacidadeDoFundo(page, id), `${onde}: fundo de ${id}`).toBe(1);
    if (onde === 'Roteiro') expect(await opacidadeDoFundo(page, 'contagem'), 'fundo da contagem').toBe(1);
  });
  expect(await opacidadeDoFundo(page, 'transferir-bia'), 'fundo do menu').toBe(1);

  // Controle: sem a preferência, a mesma medida encontra o vidro.
  const outra = await page.context().newPage();
  await outra.setViewportSize({ width: 393, height: 852 });
  await montar(outra, [{ name: 'prefers-reduced-transparency', value: 'no-preference' }]);
  expect((await comVidro(outra)).length, 'controle').toBeGreaterThan(0);
});

test('P126: "Reduzir movimento": abrir e fechar folha, detalhe, menu e trocar de aba não animam; sem ela, animam', async ({
  page,
}) => {
  /** Anota toda animação ou transição com duração que comece na página. */
  const vigiar = (p: Page) =>
    p.evaluate(() => {
      const w = window as unknown as { __animou: string[] };
      w.__animou = [];
      const olhar = () => {
        for (const a of document.getAnimations()) {
          const t = a.effect?.getComputedTiming();
          const alvo = (a.effect as KeyframeEffect | null)?.target as HTMLElement | null | undefined;
          if (t && Number(t.activeDuration) > 1)
            w.__animou.push(
              `${alvo?.dataset.testid ?? alvo?.tagName ?? '?'}: ${Math.round(Number(t.activeDuration))} ms`,
            );
        }
        requestAnimationFrame(olhar);
      };
      olhar();
    });
  const animou = (p: Page) => p.evaluate(() => [...new Set((window as unknown as { __animou: string[] }).__animou)]);
  const passear = async (p: Page) => {
    await vigiar(p);
    await abrirConta(p);
    await fecharCamada(p);
    await p.getByTestId('abrir-reserva-r1').click();
    await expect(p.getByTestId('detalhe-reserva')).toBeVisible();
    await p.waitForTimeout(150);
    await p.getByTestId('fechar-detalhe').click();
    await expect(p.getByTestId('detalhe-reserva')).toHaveCount(0);
    await abrirMembro(p, 'bia');
    await p.waitForTimeout(150);
    return animou(p);
  };
  await montar(page, [{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  expect(await passear(page)).toEqual([]);

  const outra = await page.context().newPage();
  await outra.setViewportSize({ width: 393, height: 852 });
  await montar(outra, [{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  expect((await passear(outra)).length, 'controle').toBeGreaterThan(0);
});
