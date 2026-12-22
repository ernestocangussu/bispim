import type { Page } from '@playwright/test';
import { ESTADOS_F10, ESTADOS_F10_IPHONE } from './f10-apoio';
import { conferirDentroDaTela } from './f14-tela-apoio';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F10, PR 3, C29: o ícone do tipo e o crédito em 393 px (iphone-pro) e 440 px (iphone-pro-max), com a letra em 100% e em
// 125%, e em 899 px no computador, nos dois temas: nada cortado nem sobreposto. O contraste das mesmas telas está em
// f16-visual.spec.ts (iPhone) e em f10-largura.spec.ts (899 px).

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

/** Problemas de cada linha com ícone e do crédito. */
const problemas = (page: Page) =>
  page.evaluate(() => {
    const ruins: string[] = [];
    const textos = (e: Element) => {
      const r: { t: string; c: DOMRect; pai: Element }[] = [];
      const passo = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      while (passo.nextNode()) {
        const pai = passo.currentNode.parentElement!;
        if (!passo.currentNode.textContent!.trim() || pai.closest('.so-leitor')) continue;
        const f = document.createRange();
        f.selectNodeContents(passo.currentNode);
        for (const c of f.getClientRects())
          if (c.width > 1) r.push({ t: passo.currentNode.textContent!.trim().slice(0, 30), c, pai });
      }
      return r;
    };
    const cruza = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const visivel = (e: Element) => e.getClientRects().length > 0;
    const icones = [...document.querySelectorAll<HTMLElement>('[data-testid^="tipo-lugar-"]')].filter(visivel);
    for (const alvo of icones) {
      const id = alvo.dataset.testid!;
      const i = alvo.querySelector('svg')!.getBoundingClientRect();
      const linha = [...document.querySelectorAll(`[data-testid="${id.replace('tipo-lugar-', 'lugar-')}"]`)].find(
        (e) => visivel(e) && e.contains(alvo),
      );
      if (!linha) {
        ruins.push(`${id}: fora do cartão do lugar`);
        continue;
      }
      const cartao = linha.getBoundingClientRect();
      if (i.width < 12 || Math.abs(i.width - i.height) > 1) ruins.push(`${id}: ${i.width} × ${i.height}`);
      if (
        i.left < cartao.left - 0.5 ||
        i.right > cartao.right + 0.5 ||
        i.top < cartao.top - 0.5 ||
        i.bottom > cartao.bottom + 0.5
      )
        ruins.push(`${id}: ícone fora do cartão`);
      for (const x of textos(linha)) if (cruza(i, x.c)) ruins.push(`${id}: ícone sobre "${x.t}"`);
      for (const s of linha.querySelectorAll('svg'))
        if (s !== alvo.querySelector('svg') && cruza(i, s.getBoundingClientRect()))
          ruins.push(`${id}: ícone sobre ícone`);
    }
    const credito = [...document.querySelectorAll('[data-testid="credito-osm"]')].filter(visivel);
    if (credito.length !== 1) ruins.push(`${credito.length} créditos`);
    const conferir = credito[0] ? [...icones.map((e) => e.closest('[data-testid^="lugar-"]')!), credito[0]] : [];
    for (const e of conferir)
      for (const { t, c, pai } of textos(e)) {
        if (c.left < -0.5 || c.right > innerWidth + 0.5) ruins.push(`fora da tela: "${t}"`);
        for (let p: Element | null = pai; p && p !== document.body; p = p.parentElement)
          if (['hidden', 'clip'].includes(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1)
            ruins.push(`cortado: "${t}"`);
      }
    return { ruins: [...new Set(ruins)], icones: icones.length };
  });

const deCadaTipo = (estados: typeof ESTADOS_F10) => estados.filter((e) => e.nome.includes('de cada tipo'));

for (const tema of ['light', 'dark'] as const) {
  const emTema = `tema ${tema === 'light' ? 'claro' : 'escuro'}`;
  for (const letra of [100, 125])
    for (const estado of deCadaTipo(ESTADOS_F10_IPHONE))
      test(`C29: ${estado.nome}, ${emTema}, letra em ${letra}%: ícone, nome e crédito inteiros e sem sobrepor`, async ({
        page,
      }, info) => {
        test.skip(info.project.name === 'desktop', 'medido nas larguras do iPhone');
        expect(page.viewportSize()!.width).toBe(info.project.name === 'iphone-pro' ? 393 : 440);
        await page.emulateMedia({ colorScheme: tema });
        await estado.abrir(page);
        await page.evaluate((f) => {
          const raiz = document.documentElement;
          raiz.style.setProperty('font-size', `${parseFloat(getComputedStyle(raiz).fontSize) * f}px`, 'important');
        }, letra / 100);
        await esperarParada(page);
        expect(await problemas(page)).toEqual({ ruins: [], icones: 8 });
        await conferirDentroDaTela(page, estado.nome);
      });

  for (const estado of deCadaTipo(ESTADOS_F10))
    test(`C29: 899 px: ${estado.nome}, ${emTema}: ícone, nome e crédito inteiros e sem sobrepor`, async ({
      page,
    }, info) => {
      test.skip(info.project.name !== 'desktop', 'a seção Lugares só existe no computador');
      await page.setViewportSize({ width: 899, height: 1400 });
      await page.emulateMedia({ colorScheme: tema });
      await estado.abrir(page);
      expect(await problemas(page)).toEqual({ ruins: [], icones: 8 });
      await conferirDentroDaTela(page, estado.nome);
    });
}
