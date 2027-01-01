import type { Locator, Page } from '@playwright/test';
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
    /**
     * O pedaço que se vê: o que está rolado para trás do pé da folha, ou que uma caixa corta (`hidden`, `clip`), não cobre nada.
     * `cortado`: quanto da altura a caixa cortou, sem contar o que se alcança rolando.
     */
    const visto = (r: DOMRect, e: Element) => {
      let [topo, base, cortado] = [r.top, r.bottom, 0];
      for (let p: Element | null = e; p && p !== document.body; p = p.parentElement) {
        const rolagem = getComputedStyle(p).overflowY;
        if (rolagem === 'visible' || p.scrollHeight <= p.clientHeight) continue;
        const c = p.getBoundingClientRect();
        const antes = Math.max(0, base - topo);
        [topo, base] = [Math.max(topo, c.top), Math.min(base, c.bottom)];
        if (/hidden|clip/.test(rolagem)) cortado += antes - Math.max(0, base - topo);
      }
      return { r: new DOMRect(r.left, topo, r.width, Math.max(0, base - topo)), cortado };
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
        for (const [linha, caixa] of [...f.getClientRects()].filter((r) => r.width > 1).entries()) {
          const { r, cortado } = visto(caixa, e);
          textos.push({ o, r, no });
          // Única exceção a "nada é cortado" (F16, B6): em `trocar-viagem`, o nome encurta depois de 2 linhas.
          const podeEncurtar = linha >= 2 && e.closest('[data-testid="trocar-viagem"]');
          if (cortado > 1 && !podeEncurtar) ruins.add(`${onde}: "${o}" cortado na vertical`);
        }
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

/**
 * O começo e o fim do alvo se alcançam rolando, sem nada por cima. Para o que pode ser mais alto que a área visível, conforme a
 * fonte. Rola só o que a pessoa consegue rolar (`scrollIntoView` rolaria também o que tem `overflow: hidden`).
 */
export async function comecoEFimAoRolar(alvo: Locator, onde: string): Promise<void> {
  for (const ponta of ['começo', 'fim'] as const)
    await expect
      .poll(
        () =>
          alvo.evaluate((e, comeco) => {
            for (let p: Element | null = e; p; p = p.parentElement) {
              if (!/auto|scroll/.test(getComputedStyle(p).overflowY) || p.scrollHeight <= p.clientHeight) continue;
              const [a, c] = [e.getBoundingClientRect(), p.getBoundingClientRect()];
              const quanto =
                p === e ? (comeco ? -p.scrollHeight : p.scrollHeight) : comeco ? a.top - c.top : a.bottom - c.bottom;
              p.scrollBy({ top: quanto, behavior: 'instant' });
            }
            // Só nós de texto: a caixa de um elemento de dentro contaria como uma linha.
            const f = document.createRange();
            const linhas: DOMRect[] = [];
            const passo = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
            while (passo.nextNode()) {
              f.selectNodeContents(passo.currentNode);
              linhas.push(...[...f.getClientRects()].filter((r) => r.width > 1));
            }
            if (linhas.length === 0) return ['sem texto'];
            const texto = comeco
              ? linhas.reduce((x, y) => (y.top < x.top ? y : x))
              : linhas.reduce((x, y) => (y.bottom > x.bottom ? y : x));
            const caixa = e.getBoundingClientRect();
            const meio = caixa.left + caixa.width / 2;
            // A borda da caixa e a linha de texto daquela ponta, de alto a baixo.
            const pontos: [string, number, number][] = [
              ['borda', meio, comeco ? caixa.top + 1 : caixa.bottom - 1],
              ['texto, alto', texto.left + texto.width / 2, texto.top + 1],
              ['texto, baixo', texto.left + texto.width / 2, texto.bottom - 1],
              ['texto, esquerda', texto.left + 1, texto.top + texto.height / 2],
              ['texto, direita', texto.right - 1, texto.top + texto.height / 2],
            ];
            return pontos.flatMap(([o, x, y]) => {
              const topo = document.elementFromPoint(x, y);
              if (topo && e.contains(topo)) return [];
              const t = topo as HTMLElement | null;
              return [`${o} (${Math.round(x)},${Math.round(y)}): ${t?.dataset.testid ?? t?.tagName ?? 'fora da tela'}`];
            });
          }, ponta === 'começo'),
        { message: `${onde}: ${ponta} fora da vista ou coberto` },
      )
      .toEqual([]);
}
