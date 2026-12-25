import type { Page } from '@playwright/test';
import { abrirIphone, abrirLugares, abrirMenu, D, IPHONE, IPHONE_LUGARES, J, type MundoF10 } from './f10-apoio';
import { abrirNota, campoNota, dialogoNota, NOTA_CHEIA, notaNoCartao, salvarNota } from './f10-nota-apoio';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { alcancavel } from './f16-apoio';
import { contrastes, contrastesForaDaBarra } from './f16-contraste';
import { esperarLeitura, esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F10, PR 6, C70: a lista e o diálogo da nota em 393 px (iphone-pro) e 440 px (iphone-pro-max), com a letra em 100% e 125%, e
// em 899 px no computador, nos dois temas, com uma nota de 1.000 caracteres e uma palavra de 200 sem espaço: nada cortado
// nem sobreposto, e tudo se alcança. O /admin também é medido nas larguras do iPhone, onde a pessoa escreve a nota.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const LONGO =
  'Restaurante e Mirante do Farol Velho da Praia Grande de São João, Sala dos Navegantes & Jardim, com vista';
const DIALOGO = 'dialog[open]';
const LINHAS = '[data-testid^="lugar-"]';
/** Notas cheias em lugares vizinhos, um com nome longo, ícone e horário, e um lugar sem nota. */
const cheia = (id: string) => (m: MundoF10) => {
  for (const l of m.lugares) if (l.id !== 'bar') l.nota = NOTA_CHEIA;
  Object.assign(m.lugarPorId(id)!, { nome: LONGO, tipoLugar: 'museu', horario: 'Mo-Su 12:00-15:00,18:00-02:00' });
};
const abrirCheia = async (page: Page) => {
  const { m } = await abrirLugares(page, { mais: cheia('cafe') });
  await esperarLeitura(page);
  return m;
};
const conflito = async (page: Page) => {
  const m = await abrirCheia(page);
  await abrirNota(page, 'cafe', D(8));
  await campoNota(page).fill(`${NOTA_CHEIA.slice(0, 999)}!`);
  return async () => {
    m.lugarPorId('cafe')!.nota = `${NOTA_CHEIA.slice(0, 999)}?`;
    await salvarNota(page).click();
    await expect(page.getByTestId('nota-atual')).toBeVisible();
    await esperarParada(page);
  };
};

interface Cena {
  nome: string;
  computador: boolean;
  partes: string;
  abrir(page: Page): Promise<void>;
}
const CENAS: Cena[] = [
  ...(
    [
      ['Roteiro', IPHONE],
      ['Lugares', IPHONE_LUGARES],
    ] as const
  ).map(([aba, caminho]) => ({
    nome: `iPhone, ${aba}`,
    computador: false,
    partes: LINHAS,
    async abrir(page: Page) {
      await abrirIphone(page, { caminho, mais: cheia('cafe') });
      await expect(notaNoCartao(page, 'cafe', J(15))).toBeVisible();
    },
  })),
  {
    nome: 'computador, Lugares',
    computador: true,
    partes: LINHAS,
    async abrir(page) {
      await abrirCheia(page);
      await expect(notaNoCartao(page, 'cafe', D(8))).toBeVisible();
    },
  },
  {
    nome: 'diálogo da nota, cheia',
    computador: true,
    partes: DIALOGO,
    async abrir(page) {
      await abrirCheia(page);
      await abrirNota(page, 'cafe', D(8));
    },
  },
  {
    nome: 'diálogo da nota, acima do limite',
    computador: true,
    partes: DIALOGO,
    async abrir(page) {
      await abrirCheia(page);
      await abrirNota(page, 'cafe', D(8));
      await campoNota(page).fill(`${NOTA_CHEIA}!`);
      await salvarNota(page).click();
      await expect(page.getByTestId('erro-lugar-nota')).toBeVisible();
    },
  },
  {
    nome: 'diálogo da nota, com a de outra pessoa',
    computador: true,
    partes: DIALOGO,
    abrir: async (page) => (await conflito(page))(),
  },
  {
    nome: 'confirmação de excluir, com a nota',
    computador: true,
    partes: DIALOGO,
    async abrir(page) {
      await abrirCheia(page);
      await abrirMenu(page, 'cafe', D(8));
      await page.getByTestId('excluir-lugar').click();
      await expect(page.getByTestId('nota-a-apagar')).toBeVisible();
    },
  },
];

/** Texto ou ícone sobre outro, cortado, ou fora da tela ou da parte. Conta também as notas medidas. */
const problemas = (page: Page, partes: string) =>
  page.evaluate((partes) => {
    const ruins = new Set<string>();
    /** O pedaço que se vê, sem o que está rolado para fora. */
    const visto = (r: DOMRect, e: Element) => {
      let [topo, base] = [r.top, r.bottom];
      for (let p: Element | null = e; p && p !== document.body; p = p.parentElement) {
        if (!/auto|scroll/.test(getComputedStyle(p).overflowY) || p.scrollHeight <= p.clientHeight) continue;
        const c = p.getBoundingClientRect();
        [topo, base] = [Math.max(topo, c.top), Math.min(base, c.bottom)];
      }
      return base - topo > 1 ? new DOMRect(r.left, topo, r.width, base - topo) : null;
    };
    for (const parte of document.querySelectorAll<HTMLElement>(partes)) {
      if (parte.getClientRects().length === 0) continue;
      const onde = parte.dataset.testid ?? parte.tagName.toLowerCase();
      const coisas: { o: string; r: DOMRect; no: Node }[] = [];
      const por = (o: string, r: DOMRect, e: Element, no: Node) => {
        const v = r.width > 1 ? visto(r, e) : null;
        if (v) coisas.push({ o, r: v, no });
      };
      const passo = document.createTreeWalker(parte, NodeFilter.SHOW_TEXT);
      while (passo.nextNode()) {
        const no = passo.currentNode;
        const e = no.parentElement!;
        const o = no.textContent!.trim().slice(0, 30);
        if (!o || e.closest('.so-leitor, svg, style, script, textarea')) continue;
        const faixa = document.createRange();
        faixa.selectNodeContents(no);
        for (const r of faixa.getClientRects()) por(`"${o}"`, r, e, no);
        for (let p: Element | null = e; p && p !== document.body; p = p.parentElement) {
          const c = getComputedStyle(p);
          if (/hidden|clip/.test(c.overflowX) && p.scrollWidth > p.clientWidth + 1)
            ruins.add(`${onde}: "${o}" cortado`);
          if (/hidden|clip/.test(c.overflowY) && p.scrollHeight > p.clientHeight + 2)
            ruins.add(`${onde}: "${o}" cortado na altura`);
          if (/auto|scroll/.test(c.overflowX) && p.scrollWidth > p.clientWidth + 1)
            ruins.add(`${onde}: "${o}" rola de lado`);
          if (p === parte) break;
        }
      }
      for (const e of parte.querySelectorAll('svg, textarea'))
        if (e.getClientRects().length > 0 && !e.closest('.so-leitor')) {
          por(e.tagName.toLowerCase(), e.getBoundingClientRect(), e.parentElement!, e);
          if (e.tagName === 'TEXTAREA' && e.scrollWidth > e.clientWidth + 1) ruins.add(`${onde}: o campo rola de lado`);
        }
      const p = parte.getBoundingClientRect();
      for (const [i, a] of coisas.entries()) {
        if (a.r.left < -0.5 || a.r.right > innerWidth + 0.5) ruins.add(`${onde}: ${a.o} fora da tela`);
        if (a.r.left < p.left - 0.5 || a.r.right > p.right + 0.5) ruins.add(`${onde}: ${a.o} fora da parte`);
        for (const b of coisas.slice(i + 1)) {
          if (a.no === b.no) continue;
          const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
          const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          if (x > 1 && y > 1) ruins.add(`${onde}: ${a.o} sobre ${b.o} (${x.toFixed(1)} × ${y.toFixed(1)})`);
        }
      }
    }
    return [...ruins];
  }, partes);

/** Cada texto, campo e botão do diálogo, trazido à vista: o que ainda fica coberto ou fora da tela. */
const inalcancaveis = (page: Page) =>
  page.locator(DIALOGO).evaluate((dialogo) => {
    const ruins: string[] = [];
    const ver = (e: HTMLElement, block: ScrollLogicalPosition, y: (r: DOMRect) => number) => {
      e.scrollIntoView({ block, behavior: 'instant' });
      const r = e.getBoundingClientRect();
      if (r.width < 2) return;
      const t = document.elementFromPoint(r.left + r.width / 2, y(r));
      if (!t || !(e.contains(t) || t.contains(e)))
        ruins.push(`${e.dataset.testid ?? e.tagName} "${e.textContent.trim().slice(0, 30)}" em ${Math.round(y(r))}`);
    };
    // O alto e o fim de cada um: um texto mais alto que a tela precisa ser lido até o fim.
    for (const e of dialogo.querySelectorAll<HTMLElement>('h2, p, label, button, textarea, [data-testid]')) {
      if (e.closest('.so-leitor') || getComputedStyle(e).visibility === 'hidden') continue;
      ver(e, 'start', (r) => r.top + 3);
      ver(e, 'end', (r) => r.bottom - 3);
    }
    return ruins;
  });

/** A parte do diálogo que rola, e os `data-testid` que estão nela; null se tudo cabe. */
const areaQueRola = (page: Page) =>
  page.locator(DIALOGO).evaluate((dialogo) => {
    const area = [...dialogo.querySelectorAll('*:not(textarea)')].find(
      (e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1,
    );
    if (!area) return null;
    const { top: topo, bottom: base } = area.getBoundingClientRect();
    const donos = [...area.querySelectorAll<HTMLElement>('[data-testid]')].map((e) => e.dataset.testid!);
    return { topo, base, donos };
  });

const aumentar = (page: Page, letra: number) =>
  page.evaluate((f) => {
    const raiz = document.documentElement;
    raiz.style.setProperty('font-size', `${parseFloat(getComputedStyle(raiz).fontSize) * f}px`, 'important');
  }, letra / 100);

async function conferir(page: Page, cena: Cena, letra = 100) {
  await cena.abrir(page);
  await aumentar(page, letra);
  for (const tema of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: tema });
    await esperarParada(page);
    expect.soft(await problemas(page, cena.partes), tema).toEqual([]);
    await conferirDentroDaTela(page, `${cena.nome}, ${tema}`);
    expect.soft((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);
    const area = cena.partes === DIALOGO ? await areaQueRola(page) : null;
    const medidas = (await (cena.computador ? contrastes : contrastesForaDaBarra)(page)).filter(
      // A linha rolada para fora do diálogo não se vê, mas `contrastes` a mede sobre os botões do pé.
      (x) => !area?.donos.includes(x.dono) || (x.y >= area.topo - 0.5 && x.fim <= area.base + 0.5),
    );
    expect(medidas.length).toBeGreaterThan(2);
    expect
      .soft(
        medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`),
        tema,
      )
      .toEqual([]);
  }
  if (cena.partes === DIALOGO) expect(await inalcancaveis(page), 'tudo se alcança rolando').toEqual([]);
}

for (const cena of CENAS) {
  for (const letra of [100, 125])
    test(`C70: ${cena.nome}: na largura do iPhone, letra em ${letra}%: nada cortado nem sobreposto`, async ({
      page,
    }, info) => {
      test.skip(info.project.name === 'desktop', 'medido nas larguras do iPhone');
      expect(page.viewportSize()!.width).toBe(info.project.name === 'iphone-pro' ? 393 : 440);
      await conferir(page, cena, letra);
    });

  if (cena.computador)
    test(`C70: ${cena.nome}: 899 px: nada cortado nem sobreposto`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'largura do computador');
      await page.setViewportSize({ width: 899, height: 800 });
      await conferir(page, cena);
    });
}

for (const letra of [100, 125])
  test(`P439: letra em ${letra}%: no conflito com notas de 1.000 caracteres, o campo e Salvar continuam alcançáveis`, async ({
    page,
  }, info) => {
    test.skip(info.project.name === 'desktop', 'medido nas larguras do iPhone');
    const conflitar = await conflito(page);
    await aumentar(page, letra);
    await esperarParada(page);
    const medir = () =>
      dialogoNota(page).evaluate((d) => {
        const y = (id: string) => {
          const r = d.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
          return r ? [Math.round(r.top), Math.round(r.bottom)] : null;
        };
        const rola = [d, ...d.querySelectorAll('*')]
          .filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1)
          .map((e) => [
            (e as HTMLElement).dataset.testid ?? `${e.tagName}.${e.className}`,
            Math.round(e.scrollTop),
            e.scrollHeight - e.clientHeight,
          ]);
        return { atual: y('nota-atual'), campo: y('lugar-nota'), salvar: y('salvar-nota'), rola, tela: innerHeight };
      });
    const antes = await medir();
    await conflitar();
    const depois = await medir();
    info.annotations.push({ type: 'P439', description: JSON.stringify({ letra, antes, depois }) });
    for (const alvo of [campoNota(page), salvarNota(page)]) {
      await alvo.scrollIntoViewIfNeeded();
      await alcancavel(alvo, 'depois do conflito');
    }
    // Tela mais baixa, perto da que sobra com o teclado do iPhone aberto (aproximação: o teclado de verdade não encolhe a página).
    await page.setViewportSize({ width: page.viewportSize()!.width, height: 516 });
    await esperarParada(page);
    info.annotations.push({ type: 'P439, 516 px de altura', description: JSON.stringify(await medir()) });
    await campoNota(page).scrollIntoViewIfNeeded();
    await expect(campoNota(page)).toBeInViewport();
    await salvarNota(page).scrollIntoViewIfNeeded();
    await alcancavel(salvarNota(page), 'com 516 px de altura');
  });
