import type { Page } from '@playwright/test';
import { rolagem } from './f16-apoio';
import { esperarParada } from './f16-navegar';

// F16: medida de contraste pelos pixels, usada em f16-visual.spec.ts (C9) e em f16-roteiro.spec.ts (C34).

export interface Medida {
  o: string;
  /** `data-testid` mais próximo, para saber de qual dos textos iguais é a medida. */
  dono: string;
  ratio: number;
  minimo: number;
  cor: string;
  fundo: string;
  /** Topo e fim na tela, em px. */
  y: number;
  fim: number;
  /** Está dentro da barra de abas do iPhone. */
  daBarra: boolean;
}

/** O que `contrastes` lê do documento: a cor e a caixa de cada texto e ícone, com o fundo de cada ancestral. */
async function lerItens(page: Page) {
  await esperarParada(page);
  return page.evaluate(() => {
    const opacidade = (e: Element | null): number =>
      e ? parseFloat(getComputedStyle(e).opacity) * opacidade(e.parentElement) : 1;
    const fundos = (e: Element | null): string =>
      e ? `${getComputedStyle(e).backgroundColor} ${fundos(e.parentElement)}` : '';
    const desligado = (e: Element) => !!e.closest(':disabled, [aria-disabled="true"], [aria-hidden="true"]');
    /**
     * Recortado até não sobrar nada à vista, só para o leitor de tela. A caixa do texto continua inteira, e o que está
     * por trás dela muda com a fonte: no Linux, o "feito por" do checklist caía sobre o círculo verde. Recorte parcial e
     * caixa de 1 px que deixa o texto vazar continuam medidos.
     */
    const recortado = (e: Element | null): boolean => {
      if (!e) return false;
      const c = getComputedStyle(e);
      const inset = /^inset\(([\d.]+)%\)$/.exec(c.clipPath);
      if (inset && Number(inset[1]) >= 50) return true;
      const r = e.getBoundingClientRect();
      const corta = [c.overflowX, c.overflowY].every((o) => o === 'hidden' || o === 'clip');
      return (corta && r.width <= 1 && r.height <= 1) || recortado(e.parentElement);
    };
    const noTopo = (e: Element, x: number, y: number) => {
      const t = document.elementFromPoint(x, y);
      return (
        !!t && (t === e || e.contains(t) || (t.contains(e) && !(t instanceof HTMLDialogElement && !t.contains(e))))
      );
    };
    type Item = {
      o: string;
      dono: string;
      cor: string;
      op: number;
      minimo: number;
      daBarra: boolean;
      fundos: string;
      x: number;
      y: number;
      w: number;
      h: number;
    };
    const itens: Item[] = [];
    const por = (e: Element, r: DOMRect, cor: string, minimo: number, o: string) => {
      const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
      if (r.width < 2 || r.height < 2 || r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight)
        return;
      if (!noTopo(e, x, y)) return;
      const dono = e.closest<HTMLElement>('[data-testid]')?.dataset.testid ?? '';
      const daBarra = !!e.closest('.abas');
      const caixa = { x: r.left, y: r.top, w: r.width, h: r.height };
      itens.push({ o, dono, cor, op: opacidade(e), minimo, daBarra, fundos: fundos(e), ...caixa });
    };
    const minimoDoTexto = (c: CSSStyleDeclaration) =>
      Number(c.fontWeight) >= 600 || parseFloat(c.fontSize) >= 24 ? 3 : 4.5;
    const textos = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (textos.nextNode()) {
      const n = textos.currentNode;
      const e = n.parentElement!;
      if (!n.textContent?.trim() || desligado(e) || getComputedStyle(e).visibility === 'hidden' || recortado(e))
        continue;
      const faixa = document.createRange();
      faixa.selectNodeContents(n);
      for (const r of faixa.getClientRects())
        por(e, r, getComputedStyle(e).color, minimoDoTexto(getComputedStyle(e)), n.textContent.trim().slice(0, 40));
    }
    for (const e of document.querySelectorAll<HTMLInputElement>('input, select, textarea')) {
      if (desligado(e) || ['checkbox', 'radio', 'file'].includes(e.type)) continue;
      const r = e.getBoundingClientRect();
      const c = getComputedStyle(e);
      const dentro = new DOMRect(r.left + 12, r.top + r.height / 2 - 8, Math.min(60, r.width - 24), 16);
      por(
        e,
        dentro,
        e.value ? c.color : getComputedStyle(e, '::placeholder').color,
        minimoDoTexto(c),
        `campo ${e.dataset.testid}`,
      );
    }
    for (const e of document.querySelectorAll('svg')) {
      const dono = e.closest('button, a');
      // Ícone de enfeite, ao lado de texto que diz o mesmo, também conta: a spec pede 3:1 para os ícones.
      if (dono && desligado(dono)) continue;
      const c = getComputedStyle(e.querySelector('path, circle, rect, line, polyline') ?? e);
      const cor = c.stroke !== 'none' ? c.stroke : c.fill;
      if (cor === 'none') continue;
      por(
        e,
        e.getBoundingClientRect(),
        cor,
        3,
        `ícone em ${dono?.getAttribute('aria-label') ?? dono?.textContent?.trim() ?? 'texto'}`,
      );
    }
    return itens;
  });
}

/** Fotografa o que está atrás dos textos e ícones, com eles transparentes. */
async function fotografarFundo(page: Page): Promise<string> {
  const estilo = await page.evaluateHandle(() => {
    // Folha construída: a CSP do app recusa <style> no documento.
    const f = new CSSStyleSheet();
    f.replaceSync(
      '*, *::placeholder, *::-webkit-datetime-edit { color: transparent !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important; transition: none !important; } svg { visibility: hidden !important; }',
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, f];
    return f;
  });
  const foto = (await page.screenshot({ scale: 'css' })).toString('base64');
  await estilo.evaluate((f) => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== f);
  });
  return foto;
}

/**
 * Contraste pelos pixels: lê a cor de cada texto e ícone, pinta tudo de transparente, fotografa o que está atrás (vidro,
 * capas e camadas incluídos) e compara. Vale o ponto 10% pior do fundo. Ficam de fora os controles desligados, o que
 * outra camada cobre e o texto recortado só para o leitor de tela. Mínimos da "Régua visual" da spec (19/12): texto 4,5:1; texto com peso 600 ou mais, ou de 24 px ou
 * mais, 3:1; ícones 3:1.
 *
 * A leitura e a foto são dois momentos: se a tela muda entre elas, a letra de um estado é comparada com o fundo do outro
 * (P373). Por isso lê de novo depois da foto e só mede quando as duas leituras são iguais; senão, repete.
 */
export async function contrastes(page: Page): Promise<Medida[]> {
  let itens = await lerItens(page);
  let foto: string;
  for (let vez = 1; ; vez++) {
    foto = await fotografarFundo(page);
    const depois = await lerItens(page);
    if (JSON.stringify(depois) === JSON.stringify(itens)) break;
    if (vez === 10) throw new Error('a tela não parou de mudar em 10 fotos: o contraste não foi medido');
    itens = depois;
  }
  const limpa = await page.context().newPage();
  try {
    return await limpa.evaluate(
      async ({ foto, itens }) => {
        const bytes = Uint8Array.from(atob(foto), (c) => c.charCodeAt(0));
        const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const tela = new OffscreenCanvas(img.width, img.height);
        const g = tela.getContext('2d', { willReadFrequently: true })!;
        const ler = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
        g.drawImage(img, 0, 0);
        const lum = (c: number[]) => {
          const [r, v, b] = c.map((x) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r! + 0.7152 * v! + 0.0722 * b!;
        };
        const rgba = (cor: string) => {
          ler.clearRect(0, 0, 1, 1);
          ler.fillStyle = cor;
          ler.fillRect(0, 0, 1, 1);
          const d = ler.getImageData(0, 0, 1, 1).data;
          return [d[0]!, d[1]!, d[2]!, d[3]! / 255] as const;
        };
        return itens.map((i) => {
          const d = g.getImageData(
            Math.floor(i.x),
            Math.floor(i.y),
            Math.max(1, Math.floor(i.w)),
            Math.max(1, Math.floor(i.h)),
          ).data;
          const [r, v, b, a] = rgba(i.cor);
          const alfa = a * i.op;
          const medidas: { ratio: number; fundo: string }[] = [];
          for (let p = 0; p < d.length; p += 4 * 7) {
            const f = [d[p]!, d[p + 1]!, d[p + 2]!];
            const t = [r, v, b].map((x, k) => x * alfa + f[k]! * (1 - alfa));
            const [l1, l2] = [lum(t), lum(f)];
            medidas.push({ ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05), fundo: `rgb(${f.join()})` });
          }
          medidas.sort((x, y) => x.ratio - y.ratio);
          const pior = medidas[Math.floor(medidas.length * 0.1)]!;
          return {
            o: i.o,
            dono: i.dono,
            minimo: i.minimo,
            cor: i.cor,
            ratio: Math.round(pior.ratio * 100) / 100,
            fundo: pior.fundo,
            y: i.y,
            fim: i.y + i.h,
            daBarra: i.daBarra,
          };
        });
      },
      { foto, itens },
    );
  } finally {
    await limpa.close();
  }
}

/**
 * O mesmo que `contrastes`, sem medir o texto da página no lugar em que ele passa por trás da barra de abas do iPhone
 * (P269): ali o fundo é o vidro da barra, e a posição muda com a fonte e o conteúdo. A página rola um pouco mais do que a
 * altura da barra, e tudo o que estava dela para baixo é medido acima dela, com o mesmo limite. No fim da página não há
 * como rolar: o que ainda estiver atrás da barra é medido ali mesmo. A barra em si é medida na posição inicial.
 */
export async function contrastesForaDaBarra(page: Page): Promise<Medida[]> {
  const antes = await contrastes(page);
  // Sem a barra medida (outra tela, ou camada aberta por cima), não há o que mudar.
  if (!antes.some((m) => m.daBarra)) return antes;
  const barra = await page.locator('.abas').evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { topo: r.top, altura: innerHeight - r.top };
  });
  const y = await rolagem(page).catch(() => null);
  if (y === null) return antes;
  const rolou = (await rolagem(page, y + Math.ceil(barra.altura) + 40)) - y;
  if (rolou === 0) return antes;
  const depois = await contrastes(page);
  await rolagem(page, y);
  const acima = antes.filter((m) => m.daBarra || m.fim <= barra.topo);
  const altura = page.viewportSize()!.height;
  // Do que estava da barra para baixo. O que só entrou na tela ao rolar não conta: a medida é a da tela inicial.
  const descobertos = depois.filter((m) => !m.daBarra && m.fim + rolou > barra.topo && m.y + rolou < altura);
  const atras = antes.filter((m) => !m.daBarra && m.fim > barra.topo);
  const sumidos = atras.filter(
    (a) => !descobertos.some((d) => d.o === a.o && d.dono === a.dono && Math.abs(d.y + rolou - a.y) < 2),
  );
  if (sumidos.length > 0)
    throw new Error(`atrás da barra e não medidos depois de rolar: ${sumidos.map((m) => m.o).join(', ')}`);
  return [...acima, ...descobertos];
}
