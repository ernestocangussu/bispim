import type { Locator, Page } from '@playwright/test';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { ESTADOS_F16 } from './f16-estados';
import { rolagem } from './f16-apoio';
import { expect, test } from './helpers';
import { esperarParada } from './f16-navegar';

// F16: contraste nos dois temas (C9), toque e largura no iPhone (C10) e letra 200% maior (C11), em todas as telas do PR 1.
// Área segura emulada (só no Chromium): f14-area-segura.passkey.spec.ts e f15-recuperacao.passkey.spec.ts.

test.use({ serviceWorkers: 'block' });

interface Medida {
  o: string;
  ratio: number;
  minimo: number;
  cor: string;
  fundo: string;
}

/**
 * Contraste pelos pixels: lê a cor de cada texto e ícone, pinta tudo de transparente, fotografa o que está atrás (vidro,
 * capas e camadas incluídos) e compara. Vale o ponto 10% pior do fundo. Ficam de fora os controles desligados e o que
 * outra camada cobre. Mínimos da "Régua visual" da spec (19/12): texto 4,5:1; texto com peso 600 ou mais, ou de 24 px ou
 * mais, 3:1; ícones 3:1.
 */
async function contrastes(page: Page): Promise<Medida[]> {
  await esperarParada(page);
  const itens = await page.evaluate(() => {
    const opacidade = (e: Element | null): number =>
      e ? parseFloat(getComputedStyle(e).opacity) * opacidade(e.parentElement) : 1;
    const desligado = (e: Element) => !!e.closest(':disabled, [aria-disabled="true"], [aria-hidden="true"]');
    const noTopo = (e: Element, x: number, y: number) => {
      const t = document.elementFromPoint(x, y);
      return (
        !!t && (t === e || e.contains(t) || (t.contains(e) && !(t instanceof HTMLDialogElement && !t.contains(e))))
      );
    };
    type Item = { o: string; cor: string; op: number; minimo: number; x: number; y: number; w: number; h: number };
    const itens: Item[] = [];
    const por = (e: Element, r: DOMRect, cor: string, minimo: number, o: string) => {
      const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
      if (r.width < 2 || r.height < 2 || r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight)
        return;
      if (!noTopo(e, x, y)) return;
      itens.push({ o, cor, op: opacidade(e), minimo, x: r.left, y: r.top, w: r.width, h: r.height });
    };
    const minimoDoTexto = (c: CSSStyleDeclaration) =>
      Number(c.fontWeight) >= 600 || parseFloat(c.fontSize) >= 24 ? 3 : 4.5;
    const textos = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (textos.nextNode()) {
      const n = textos.currentNode;
      const e = n.parentElement!;
      if (!n.textContent?.trim() || desligado(e) || getComputedStyle(e).visibility === 'hidden') continue;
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
          return { o: i.o, minimo: i.minimo, cor: i.cor, ratio: Math.round(pior.ratio * 100) / 100, fundo: pior.fundo };
        });
      },
      { foto, itens },
    );
  } finally {
    await limpa.close();
  }
}

test.describe('C9: contraste', () => {
  for (const tema of ['light', 'dark'] as const)
    for (const estado of ESTADOS_F16)
      test(`C9: tema ${tema === 'light' ? 'claro' : 'escuro'}: ${estado.nome}: texto 4,5:1 (3:1 em negrito ou grande) e ícones 3:1`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: tema });
        // Tela alta: o que no aparelho aparece rolando também é medido.
        const { width } = page.viewportSize()!;
        await page.setViewportSize({ width, height: 1600 });
        await estado.abrir(page);
        const medidas = await contrastes(page);
        expect(medidas.length, 'textos e ícones medidos').toBeGreaterThanOrEqual(3);
        const ruins = medidas.filter((m) => m.ratio < m.minimo);
        expect([
          ...new Set(ruins.map((m) => `${m.o}: ${m.ratio} (mínimo ${m.minimo}) ${m.cor} sobre ${m.fundo}`)),
        ]).toEqual([]);
      });

  for (const tema of ['light', 'dark'] as const)
    test(`C9: tema ${tema === 'light' ? 'claro' : 'escuro'}: no tamanho do aparelho, a barra e o topo do iPhone sobre o que rola: texto 4,5:1 (3:1 em negrito ou grande) e ícones 3:1`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: tema });
      await ESTADOS_F16.find((e) => e.nome === 'iPhone, Reservas com nomes longos e todos os tipos')!.abrir(page);
      const doVidro = /^(Reservas|Grupo|W+|A|M|ícone em (Reservas|Grupo|Trocar de viagem.*|Sua conta.*))$/;
      const ruins = new Map<string, number>();
      let medidos = 0;
      for (let y = 0; y <= 1500; y += 100) {
        await rolagem(page, y);
        for (const m of (await contrastes(page)).filter((m) => doVidro.test(m.o))) {
          medidos++;
          if (m.ratio < m.minimo) ruins.set(m.o, Math.min(m.ratio, ruins.get(m.o) ?? 99));
        }
      }
      expect(medidos).toBeGreaterThan(32);
      expect(Object.fromEntries(ruins), 'pior contraste de cada um').toEqual({});
    });

  test('C9: controle: a medida acusa um texto e um ícone apagados', async ({ page }) => {
    await ESTADOS_F16.find((e) => e.nome.startsWith('/admin, Reservas'))!.abrir(page);
    await page.getByTestId('titulo-viagem').evaluate((e) => (e.style.color = '#b0b0b0'));
    await page.getByTestId('opcoes-viagem').evaluate((e) => (e.style.color = '#d8d8d8'));
    const ruins = (await contrastes(page)).filter((m) => m.ratio < m.minimo).map((m) => m.o);
    expect(ruins).toContain('Férias na praia');
    expect(ruins).toContain('ícone em Opções da viagem');
  });

  test('C9: controle: o mesmo cinza (3,9:1) é acusado no texto comum, e não no de peso 600 nem no de 24 px', async ({
    page,
  }) => {
    await ESTADOS_F16.find((e) => e.nome.startsWith('/admin, Reservas'))!.abrir(page);
    await page.evaluate(() => {
      const caixa = document.createElement('div');
      caixa.style.cssText = 'position:fixed;inset:0;z-index:99;background:#fff;color:#808080;line-height:2';
      for (const [texto, peso, px] of [
        ['comum', 400, 17],
        ['quase negrito', 500, 23],
        ['negrito', 600, 12],
        ['grande', 400, 24],
      ] as const) {
        const p = document.createElement('p');
        p.textContent = texto;
        p.style.cssText = `font-weight:${peso};font-size:${px}px`;
        caixa.append(p);
      }
      document.body.append(caixa);
    });
    const medidas = (await contrastes(page)).filter((m) => /^(comum|quase negrito|negrito|grande)$/.test(m.o));
    expect(medidas.map((m) => [m.o, m.minimo, m.ratio < m.minimo])).toEqual([
      ['comum', 4.5, true],
      ['quase negrito', 4.5, true],
      ['negrito', 3, false],
      ['grande', 3, false],
    ]);
  });

  test('C9: o tema escuro muda as cores e o theme-color', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('entrar')).toBeVisible();
    const cores = () =>
      page.evaluate(() => ({
        fundo: getComputedStyle(document.body).backgroundColor,
        barra: [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
          .filter((m) => !m.media || matchMedia(m.media).matches)
          .map((m) => m.content),
      }));
    await page.emulateMedia({ colorScheme: 'light' });
    const claro = await cores();
    await page.emulateMedia({ colorScheme: 'dark' });
    const escuro = await cores();
    expect(escuro.fundo).not.toBe(claro.fundo);
    expect(claro.barra.length).toBeGreaterThan(0);
    expect(escuro.barra).not.toEqual(claro.barra);
  });
});

/** Controles com menos de 44 px de altura ou de largura. */
async function pequenos(page: Page): Promise<string[]> {
  const baixos = (await alturasDosControles(page))
    .filter((a) => a.altura < 43.99)
    .map((a) => `${a.id} (${a.altura.toFixed(1)} px)`);
  const estreitos = await page.locator('button:visible, a[href]:visible').evaluateAll((es) =>
    es
      .map(
        (e) => [(e as HTMLElement).dataset.testid ?? e.textContent?.trim(), e.getBoundingClientRect().width] as const,
      )
      .filter(([, w]) => w < 43.99)
      .map(([id, w]) => `${id} (${w.toFixed(1)} px de largura)`),
  );
  return [...baixos, ...estreitos];
}
const letraDaRaiz = async (page: Page, px: number) => {
  await page.evaluate((px) => document.documentElement.style.setProperty('font-size', `${px}px`, 'important'), px);
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${px}px`);
};

test.describe('C10: toque e largura no iPhone', () => {
  for (const estado of ESTADOS_F16) {
    test(`C10: ${estado.nome}: controles com 44 px e nada fora da tela`, async ({ page }) => {
      await estado.abrir(page);
      expect(await pequenos(page)).toEqual([]);
      await conferirDentroDaTela(page, estado.nome);
    });

    test(`C10/P129: ${estado.nome}: com a letra do aparelho menor (12 e 14 px), controles com 44 px`, async ({
      page,
    }) => {
      await estado.abrir(page);
      for (const px of [12, 14]) {
        await letraDaRaiz(page, px);
        expect(await pequenos(page), `letra de ${px} px`).toEqual([]);
        await conferirDentroDaTela(page, `${estado.nome}, letra de ${px} px`);
      }
    });
  }

  test('C10/P129: controle: a medida acusa um botão que encolhe com a letra', async ({ page }) => {
    await ESTADOS_F16.find((e) => e.nome.startsWith('/admin, Reservas'))!.abrir(page);
    // 2,75rem: 44 px com a letra padrão e 33 px com a de 12.
    await page
      .getByTestId('opcoes-viagem')
      .evaluate((e) => Object.assign(e.style, { width: '2.75rem', height: '2.75rem', minWidth: '0', minHeight: '0' }));
    expect(await pequenos(page)).toEqual([]);
    await letraDaRaiz(page, 12);
    expect((await pequenos(page)).join()).toMatch(/opcoes-viagem \(33\.0 px\).*opcoes-viagem \(33\.0 px de largura\)/);
  });
});

/** Textos cortados (por caixa com overflow escondido, reticências ou número de linhas) e textos por cima de outros. */
const cortadosESobrepostos = (page: Page) =>
  page.evaluate(() => {
    const problemas = new Set<string>();
    const rotulo = (e: Element) => (e as HTMLElement).dataset.testid ?? e.textContent?.trim().slice(0, 40) ?? e.tagName;
    const recortado = (e: Element | null): boolean =>
      !!e && (getComputedStyle(e).clipPath === 'inset(50%)' || recortado(e.parentElement));
    const camada = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1) ?? document.body;
    const textos: { e: Element; t: string; r: DOMRect }[] = [];
    const passo = document.createTreeWalker(camada, NodeFilter.SHOW_TEXT);
    while (passo.nextNode()) {
      const e = passo.currentNode.parentElement!;
      const t = passo.currentNode.textContent!.trim();
      const c = getComputedStyle(e);
      if (!t || recortado(e) || c.visibility === 'hidden' || e.closest('option')) continue;
      // Aba fechada do computador continua no documento, sem tamanho.
      const f = document.createRange();
      f.selectNodeContents(passo.currentNode);
      for (const r of f.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue;
        // Do texto, só a parte que aparece: uma área que rola esconde o resto, sem cortar nem sobrepor.
        let [x0, y0, x1, y1] = [r.left, r.top, r.right, r.bottom];
        for (let p: Element | null = e; p && p !== document.documentElement; p = p.parentElement) {
          const cp = getComputedStyle(p);
          const b = p.getBoundingClientRect();
          if (cp.overflowX !== 'visible') [x0, x1] = [Math.max(x0, b.left), Math.min(x1, b.right)];
          if (cp.overflowY !== 'visible') [y0, y1] = [Math.max(y0, b.top), Math.min(y1, b.bottom)];
        }
        if (x1 > x0 && y1 > y0) textos.push({ e, t: t.slice(0, 30), r: new DOMRect(x0, y0, x1 - x0, y1 - y0) });
        for (let p: Element | null = e; p && p !== document.documentElement; p = p.parentElement) {
          const cp = getComputedStyle(p);
          const b = p.getBoundingClientRect();
          // Só recorte sem rolagem é corte: área que rola mostra o resto.
          if (['hidden', 'clip'].includes(cp.overflowX) && (r.right > b.right + 1.5 || r.left < b.left - 1.5))
            problemas.add(`cortado na largura: ${rotulo(e)}`);
          // Única exceção (esclarecimento 8 de 19/12): o nome em `trocar-viagem` encurta, mas só depois de 2 linhas, e
          // só se `titulo-viagem` tem o mesmo texto, para quem usa leitor de tela. O nome inteiro à vista é medido no
          // estado "iPhone, Suas viagens" e no B6, não aqui.
          const topo = e.closest('[data-testid="trocar-viagem"]');
          const inteiro = document.querySelector('[data-testid="titulo-viagem"]')?.textContent?.trim() === t;
          if (topo?.contains(p) && inteiro && p.clientHeight >= r.height * 1.9) continue;
          if (['hidden', 'clip'].includes(cp.overflowY) && (r.bottom > b.bottom + 3 || r.top < b.top - 3))
            problemas.add(`cortado na altura: ${rotulo(e)}`);
          if (['auto', 'scroll'].includes(cp.overflowY)) break;
        }
        if (r.right > innerWidth + 1 || r.left < -1) problemas.add(`fora da tela: ${rotulo(e)}`);
      }
    }
    for (let i = 0; i < textos.length; i++)
      for (let j = i + 1; j < textos.length; j++) {
        const [a, b] = [textos[i]!, textos[j]!];
        if (a.e === b.e || a.e.contains(b.e) || b.e.contains(a.e)) continue;
        const fixo = (e: Element | null): string =>
          !e ? '' : ['fixed', 'sticky'].includes(getComputedStyle(e).position) ? rotulo(e) : fixo(e.parentElement);
        // O que fica fixo passa por cima do que rola, de propósito.
        if (fixo(a.e) !== fixo(b.e)) continue;
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 2 && h > 6) problemas.add(`sobrepostos: "${a.t}" e "${b.t}"`);
      }
    return [...problemas];
  });

/** Rola a área do controle de 20 em 20 px e diz se em alguma posição o meio dele recebe o toque. */
const recebeToqueRolando = (alvo: Locator) =>
  alvo.evaluate((e) => {
    let area: Element | null = e.parentElement;
    while (area && !(area.scrollHeight > area.clientHeight + 1 && getComputedStyle(area).overflowY !== 'visible'))
      area = area.parentElement;
    area ??= document.scrollingElement!;
    for (let y = 0; y <= area.scrollHeight - area.clientHeight; y += 20) {
      area.scrollTop = y;
      const r = e.getBoundingClientRect();
      const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (topo && (topo === e || e.contains(topo))) return true;
    }
    return false;
  });

test.describe('C11: letra 200% maior', () => {
  for (const estado of ESTADOS_F16)
    test(`C11: ${estado.nome}: nada cortado nem sobreposto, sem rolagem lateral`, async ({ page }) => {
      await estado.abrir(page);
      const antes = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
      await page.evaluate(() => {
        const w = window as unknown as { __letras: [Element, string, number][] };
        // A seção escondida do computador (`display: none`) continua no documento e não é medida.
        w.__letras = [...document.body.querySelectorAll('*')]
          .filter((e) => e.getClientRects().length > 0)
          .filter((e) => [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))
          .map((e) => [e, e.textContent!.trim().slice(0, 30), parseFloat(getComputedStyle(e).fontSize)]);
      });
      await page.evaluate(
        (px) => document.documentElement.style.setProperty('font-size', `${px * 2}px`, 'important'),
        antes,
      );
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
      await esperarParada(page);
      // Prova que a letra cresceu.
      expect(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBe(
        antes * 2,
      );
      const paradas = await page.evaluate(() =>
        (window as unknown as { __letras: [Element, string, number][] }).__letras
          .filter(([e, , px]) => e.isConnected && parseFloat(getComputedStyle(e).fontSize) < px * 1.95)
          .map(([e, t, px]) => `"${t}": ${px} → ${getComputedStyle(e).fontSize}`),
      );
      expect(paradas, 'textos que não cresceram').toEqual([]);
      const { width } = page.viewportSize()!;
      expect(await page.evaluate(() => document.documentElement.scrollWidth), 'rolagem lateral').toBeLessThanOrEqual(
        width,
      );
      const laterais = await page
        .locator('dialog[open]')
        .evaluateAll((ds) =>
          ds.filter((d) => d.scrollWidth > d.clientWidth + 1).map((d) => (d as HTMLElement).dataset.testid),
        );
      expect(laterais, 'camadas com rolagem lateral').toEqual([]);
      expect(await cortadosESobrepostos(page)).toEqual([]);
      // Todo controle da camada de cima ainda pode ser alcançado e tocado.
      const camada = (await page.locator('dialog[open]').count())
        ? page.locator('dialog[open]').last()
        : page.locator('body');
      for (const b of await camada.locator('button:visible:enabled').all())
        await b.click({ trial: true, timeout: 3000 }).catch(async (e: unknown) => {
          // O Playwright tenta poucas posições de rolagem. Uma mensagem fixa pode cobrir todas elas e ainda deixar espaço
          // para quem rola com o dedo: só falha se em nenhuma posição o meio do controle recebe o toque.
          if (!(await recebeToqueRolando(b))) throw e;
        });
    });

  test('C11: controle: a exceção do topo só vale depois de 2 linhas e com o mesmo texto em `titulo-viagem`', async ({
    page,
  }) => {
    await ESTADOS_F16.find((e) => e.nome.startsWith('iPhone, Reservas com nomes longos'))!.abrir(page);
    expect(await cortadosESobrepostos(page)).toEqual([]);
    // Uma linha só: acusa.
    await page.getByTestId('trocar-viagem').evaluate((e) => {
      const s = [...e.querySelectorAll('span')].find((x) => x.textContent!.length >= 60)!;
      Object.assign(s.style, {
        maxHeight: '1.2em',
        overflow: 'hidden',
        whiteSpace: 'normal',
        overflowWrap: 'anywhere',
      });
    });
    expect((await cortadosESobrepostos(page)).join()).toContain('cortado na altura');
    await page.reload();
    await expect(page.getByTestId('reserva-r1')).toBeVisible();
    await page.evaluate(() => document.documentElement.style.setProperty('font-size', '32px', 'important'));
    expect(await cortadosESobrepostos(page)).toEqual([]);
    // O título também encurtado: acusa.
    await page.getByTestId('titulo-viagem').evaluate((e) => (e.textContent = 'Outro nome'));
    expect((await cortadosESobrepostos(page)).join()).toContain('cortado na altura');
  });

  test('C11: controle: rolar acusa um controle que nenhuma posição descobre', async ({ page }) => {
    await ESTADOS_F16.find((e) => e.nome === 'iPhone, reserva não encontrada')!.abrir(page);
    const cartao = page.getByTestId('abrir-reserva-r1');
    expect(await recebeToqueRolando(cartao)).toBe(true);
    await page.evaluate(() => {
      const capa = document.createElement('div');
      Object.assign(capa.style, { position: 'fixed', inset: '0', zIndex: '2147483647' });
      document.body.append(capa);
    });
    expect(await recebeToqueRolando(cartao)).toBe(false);
  });

  test('C11: controle: a medida acusa texto cortado e texto sobreposto', async ({ page }) => {
    await ESTADOS_F16.find((e) => e.nome.startsWith('/admin, Reservas'))!.abrir(page);
    expect(await cortadosESobrepostos(page)).toEqual([]);
    await page.getByTestId('titulo-viagem').evaluate((e) => {
      Object.assign(e.style, { overflow: 'hidden', width: '30px', whiteSpace: 'nowrap', display: 'block' });
    });
    expect((await cortadosESobrepostos(page)).join()).toContain('cortado na largura: titulo-viagem');
    await page.getByTestId('titulo-viagem').evaluate((e) => {
      const copia = document.createElement('p');
      copia.textContent = 'por cima';
      const r = e.getBoundingClientRect();
      Object.assign(copia.style, { position: 'absolute', margin: '0', left: '0', top: '0' });
      const pai = e.parentElement!;
      pai.style.position = 'relative';
      pai.append(copia);
      const c = copia.getBoundingClientRect();
      Object.assign(copia.style, { left: `${r.left - c.left}px`, top: `${r.top - c.top}px` });
    });
    expect((await cortadosESobrepostos(page)).join()).toMatch(/sobrepostos:.*por cima/);
  });
});
