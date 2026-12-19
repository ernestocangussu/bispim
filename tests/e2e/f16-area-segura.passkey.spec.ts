import type { Page } from '@playwright/test';
import { NOVOS } from './f16-estados';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';
import { extremos, rolar } from './i01-apoio';

// F16, C10: nas telas e camadas novas, nada entra na área segura do iPhone, em pé e deitado. Só o Chromium emula a área
// segura. As telas que já existiam: f14-area-segura.passkey.spec.ts e f15-recuperacao.passkey.spec.ts. API simulada.

test.use({ serviceWorkers: 'block' });

const [TOPO, BASE] = [59, 34];

for (const tela of [
  { nome: 'iPhone Pro', width: 393, height: 852 },
  { nome: 'iPhone Pro Max', width: 440, height: 956 },
])
  for (const estado of NOVOS)
    for (const deitado of [false, true])
      test(`C10: ${tela.nome} ${deitado ? 'deitado' : 'em pé'}: ${estado.nome}: nada entra na área segura`, async ({
        page,
      }) => {
        const [largura, altura] = deitado ? [tela.height, tela.width] : [tela.width, tela.height];
        const insets = deitado
          ? { top: 0, bottom: 21, left: TOPO, right: TOPO }
          : { top: TOPO, bottom: BASE, left: 0, right: 0 };
        const cdp = await page.context().newCDPSession(page);
        await page.setViewportSize({ width: largura, height: altura });
        await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets } as never);
        await estado.abrir(page);
        const inicio = await extremos(page, 0);
        const fim = await extremos(page, 1);
        expect.soft(inicio.topo, 'topo').toBeGreaterThanOrEqual(insets.top);
        expect.soft(fim.base, 'base').toBeLessThanOrEqual(altura - insets.bottom);
        expect.soft(inicio.esquerda, 'esquerda').toBeGreaterThanOrEqual(insets.left);
        expect.soft(inicio.direita, 'direita').toBeLessThanOrEqual(largura - insets.right);
      });

interface Area {
  esquerda: number;
  direita: number;
  topo: number;
  base: number;
}

/**
 * Textos e controles que entram na área segura, com a tela rolada até a fração pedida: nos lados, em qualquer rolagem; em
 * cima, só no começo, e embaixo, só no fim (no meio, o que rola passa por ali). De cada um, vale a parte que aparece,
 * sem o que uma área com rolagem esconde. Devolve também os nomes dos controles medidos.
 */
async function invasores(page: Page, area: Area, fracao: number): Promise<{ ruins: string[]; medidos: string[] }> {
  await rolar(page, fracao);
  return page.evaluate(
    ({ area, fracao }) => {
      const ruins = new Set<string>();
      const medidos = new Set<string>();
      const recortado = (e: Element | null): boolean =>
        !!e && (getComputedStyle(e).clipPath === 'inset(50%)' || recortado(e.parentElement));
      const medir = (e: Element, r: DOMRect, nome: string) => {
        if (r.width < 1 || r.height < 1 || recortado(e) || getComputedStyle(e).visibility === 'hidden') return;
        let [x0, y0, x1, y1] = [r.left, r.top, r.right, r.bottom];
        for (let p = e.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
          const c = getComputedStyle(p);
          const b = p.getBoundingClientRect();
          if (c.overflowX !== 'visible') [x0, x1] = [Math.max(x0, b.left), Math.min(x1, b.right)];
          if (c.overflowY !== 'visible') [y0, y1] = [Math.max(y0, b.top), Math.min(y1, b.bottom)];
        }
        if (x1 - x0 < 1 || y1 - y0 < 1) return;
        medidos.add(nome);
        // A rolagem para em pixel inteiro: menos de 1 px é a fração que sobra.
        if (x0 <= area.esquerda - 1) ruins.add(`${nome}: esquerda ${x0.toFixed(1)} < ${area.esquerda}`);
        if (x1 >= area.direita + 1) ruins.add(`${nome}: direita ${x1.toFixed(1)} > ${area.direita}`);
        if (fracao === 0 && y0 <= area.topo - 1) ruins.add(`${nome}: topo ${y0.toFixed(1)} < ${area.topo}`);
        if (fracao === 1 && y1 >= area.base + 1) ruins.add(`${nome}: base ${y1.toFixed(1)} > ${area.base}`);
      };
      for (const e of document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea'))
        medir(e, e.getBoundingClientRect(), e.dataset.testid ?? e.getAttribute('aria-label') ?? e.textContent!.trim());
      const passo = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (passo.nextNode()) {
        const t = passo.currentNode.textContent!.trim();
        if (!t) continue;
        const f = document.createRange();
        f.selectNodeContents(passo.currentNode);
        for (const r of f.getClientRects()) medir(passo.currentNode.parentElement!, r, `"${t.slice(0, 30)}"`);
      }
      return { ruins: [...ruins], medidos: [...medidos] };
    },
    { area, fracao },
  );
}

test.describe('C10/C11: /admin deitado, com área segura e letra 200% maior', () => {
  const ADMIN = NOVOS.filter((e) => e.nome.startsWith('/admin'));
  // Passos curtos: com a letra grande cabe pouco por vez, e cada controle tem de aparecer em algum deles.
  const FRACOES = Array.from({ length: 21 }, (_, i) => i / 20);

  const preparar = async (page: Page, [largura, altura]: readonly [number, number], nome: string): Promise<Area> => {
    const insets = { top: 0, bottom: 21, left: TOPO, right: TOPO };
    const cdp = await page.context().newCDPSession(page);
    await page.setViewportSize({ width: largura, height: altura });
    await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets } as never);
    await ADMIN.find((e) => e.nome === nome)!.abrir(page);
    const px = await page.evaluate(() => {
      const raiz = document.documentElement;
      const antes = parseFloat(getComputedStyle(raiz).fontSize);
      raiz.style.setProperty('font-size', `${antes * 2}px`, 'important');
      return { antes, depois: parseFloat(getComputedStyle(raiz).fontSize) };
    });
    expect(px.depois, 'a letra cresceu').toBe(px.antes * 2);
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
    await esperarParada(page);
    return { esquerda: TOPO, direita: largura - TOPO, topo: 0, base: altura - 21 };
  };

  for (const tela of [
    [932, 430],
    [956, 440],
  ] as const) {
    for (const { nome } of ADMIN)
      test(`C10/C11: ${tela.join('x')}: ${nome}: nenhum texto ou controle na área segura`, async ({ page }) => {
        const area = await preparar(page, tela, nome);
        const ruins = new Set<string>();
        const medidos = new Set<string>();
        for (const f of FRACOES) {
          const m = await invasores(page, area, f);
          m.ruins.forEach((x) => ruins.add(x));
          m.medidos.forEach((x) => medidos.add(x));
        }
        expect([...ruins]).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), 'rolagem lateral').toBeLessThanOrEqual(
          tela[0],
        );
        if (nome.includes('Reservas com reserva')) {
          // Prova que os botões da reserva foram medidos, e que cada um pode ser tocado.
          const reserva = page.getByTestId('reserva-r1');
          for (const rotulo of ['Baixar', 'Apagar', 'Editar', 'Excluir']) {
            expect([...medidos], rotulo).toContain(`"${rotulo}"`);
            await reserva.getByText(rotulo, { exact: true }).click({ trial: true });
          }
        }
      });

    test(`C10/C11: ${tela.join('x')}: controle: a medida acusa a tela que ignora a área segura, nos lados e embaixo`, async ({
      page,
    }) => {
      const area = await preparar(page, tela, '/admin, Reservas com reserva e anexo');
      expect((await invasores(page, area, 0)).ruins).toEqual([]);
      const empurrar = (id: string, estilo: Record<string, string>) =>
        page.getByTestId(id).evaluate((e, estilo) => Object.assign(e.style, estilo), estilo);
      await empurrar('excluir-reserva-r1', { position: 'fixed', right: '10px', top: '100px' });
      expect((await invasores(page, area, 0)).ruins.join()).toMatch(/excluir-reserva-r1: direita/);
      await empurrar('excluir-reserva-r1', { top: 'auto', bottom: '2px' });
      expect((await invasores(page, area, 1)).ruins.join()).toMatch(/excluir-reserva-r1: base/);
      // A barra lateral inteira, 60 px para a esquerda (é onde ela ficava antes da correção).
      await page.getByTestId('abrir-conta').evaluate((e) => {
        let barra = e as HTMLElement;
        while (barra.parentElement && barra.parentElement.getBoundingClientRect().width < innerWidth / 2)
          barra = barra.parentElement;
        barra.style.transform = 'translateX(-60px)';
      });
      expect((await invasores(page, area, 0)).ruins.join()).toMatch(/abrir-conta: esquerda/);
    });
  }
});
