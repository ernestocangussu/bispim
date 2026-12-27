import type { Page } from '@playwright/test';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { contrastes, contrastesForaDaBarra } from './f16-contraste';
import { esperarParada } from './f16-navegar';
import { expect } from './helpers';

// F05, larguras: o que f05-gastos-largura.spec.ts (PR 1) e f05-acertos-largura.spec.ts (PR 2) medem do mesmo jeito.

export const aumentar = (page: Page, letra: number) =>
  page.evaluate((f) => {
    const raiz = document.documentElement;
    raiz.style.setProperty('font-size', `${parseFloat(getComputedStyle(raiz).fontSize) * f}px`, 'important');
  }, letra / 100);

/** Textos cortados ou por cima de outros, dentro das partes; e os que saem da tela. */
const problemas = (page: Page, partes: string) =>
  page.evaluate((partes) => {
    const ruins = new Set<string>();
    /** O pedaço que se vê: o que está rolado para trás do pé da folha não cobre nada. */
    const visto = (r: DOMRect, e: Element) => {
      let [topo, base] = [r.top, r.bottom];
      for (let p: Element | null = e; p && p !== document.body; p = p.parentElement) {
        if (!/auto|scroll/.test(getComputedStyle(p).overflowY) || p.scrollHeight <= p.clientHeight) continue;
        const c = p.getBoundingClientRect();
        [topo, base] = [Math.max(topo, c.top), Math.min(base, c.bottom)];
      }
      return new DOMRect(r.left, topo, r.width, Math.max(0, base - topo));
    };
    for (const parte of document.querySelectorAll<HTMLElement>(partes)) {
      if (parte.getClientRects().length === 0) continue;
      const onde = parte.dataset.testid ?? parte.tagName;
      const textos: { o: string; r: DOMRect; no: Node }[] = [];
      const passo = document.createTreeWalker(parte, NodeFilter.SHOW_TEXT);
      while (passo.nextNode()) {
        const no = passo.currentNode;
        const e = no.parentElement!;
        const o = no.textContent!.trim().slice(0, 30);
        if (!o || e.closest('.so-leitor, svg, option')) continue;
        const f = document.createRange();
        f.selectNodeContents(no);
        for (const r of f.getClientRects()) if (r.width > 1) textos.push({ o, r: visto(r, e), no });
        for (let p: Element | null = e; p && parte.contains(p); p = p.parentElement)
          if (/hidden|clip/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1)
            ruins.add(`${onde}: "${o}" cortado`);
      }
      for (const [i, a] of textos.entries()) {
        if (a.r.left < -0.5 || a.r.right > innerWidth + 0.5) ruins.add(`${onde}: "${a.o}" fora da tela`);
        for (const b of textos.slice(i + 1)) {
          if (a.no === b.no) continue;
          const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
          const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          if (x > 1 && y > 1) ruins.add(`${onde}: "${a.o}" sobre "${b.o}"`);
        }
      }
    }
    return [...ruins];
  }, partes);

/** Contraste do que se vê: a linha rolada para trás do pé da folha não conta. */
async function contraste(page: Page, onde: string) {
  const area = await page.evaluate(() => {
    const d = document.querySelector('dialog[open]');
    const a = [...(d?.querySelectorAll('*') ?? [])].find(
      (e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1,
    );
    if (!a) return null;
    const { top, bottom } = a.getBoundingClientRect();
    const donos = [...a.querySelectorAll<HTMLElement>('[data-testid]')].map((e) => e.dataset.testid!);
    // Os textos sem `data-testid` próprio, cortados como em `contrastes`.
    const textos: string[] = [];
    const passo = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
    while (passo.nextNode()) textos.push(passo.currentNode.textContent!.trim().slice(0, 40));
    return { top, bottom, donos, textos };
  });
  const naFolha = (await page.locator('dialog[open]').count()) > 0;
  const medidas = (await (naFolha ? contrastes : contrastesForaDaBarra)(page)).filter(
    (x) =>
      !area ||
      !(area.donos.includes(x.dono) || area.textos.includes(x.o)) ||
      (x.y >= area.top - 0.5 && x.fim <= area.bottom + 0.5),
  );
  expect(medidas.length, onde).toBeGreaterThan(3);
  expect
    .soft(
      medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`),
      onde,
    )
    .toEqual([]);
}
/** Tudo dentro da tela, sem corte nem sobreposição, controles de 44 px e contraste. */
export async function conferir(page: Page, onde: string, partes: string) {
  await esperarParada(page);
  await conferirDentroDaTela(page, onde);
  expect.soft(await problemas(page, partes), onde).toEqual([]);
  expect
    .soft(
      (await alturasDosControles(page)).filter((a) => a.altura < 43.99),
      `44 px: ${onde}`,
    )
    .toEqual([]);
  await contraste(page, onde);
}
