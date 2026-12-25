import type { Page } from '@playwright/test';
import { abrirDias, abrirLugares, barra, D, dialogoDias, TIPOS_LUGAR, VISITAR, type MundoF10 } from './f10-apoio';
import { TELAS, TERCA_FECHADA, type Novo } from './f10-horario-apoio';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { contrastes, contrastesForaDaBarra } from './f16-contraste';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F10, PR 4, C58: o horário na linha do lugar, o crédito com o aviso e o diálogo dos dias, em 393 px (iphone-pro) e 440 px
// (iphone-pro-max), com a letra em 100% e 125%, e em 899 px no computador, nos dois temas: nada cortado nem sobreposto. O
// /admin também é medido nas larguras do iPhone, onde a pessoa edita os lugares (PR 5).

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const LONGO =
  'Restaurante e Mirante do Farol Velho da Praia Grande de São João, Sala dos Navegantes & Jardim, com vista';
/** Nomes curtos e longos com cada forma de horário, da mais curta à mais longa. */
const cheia = (dias: string[]) => (_: MundoF10, lugar: Novo) => {
  const formas = ['24/7', 'closed', TERCA_FECHADA, 'Mo-Su 12:00-15:00,18:00-02:00'];
  const tres = 'Mo-Su 08:30-11:30,12:30-15:30,18:30-22:30';
  for (const [i, horario] of [...formas, tres].entries()) {
    const tipoLugar = TIPOS_LUGAR[i]!;
    lugar(`curto${i}`, horario, dias, { tipoLugar });
    lugar(`longo${i}`, horario, dias, { nome: LONGO, tipoLugar });
  }
  lugar('largo', TERCA_FECHADA, dias, { nome: 'W'.repeat(120) });
  lugar('sem', null, dias);
};

interface Cena {
  nome: string;
  computador: boolean;
  /** O que é medido, um a um, e quantos horários ou "fechado" têm de aparecer. */
  partes: string;
  minimo: number;
  /** A lista rola dentro do diálogo: medida em cada altura. O contraste, que não sabe o que está rolado para fora, sai da cena curta. */
  rola?: boolean;
  /** Com `rola`: em tela alta ou letra menor, a lista pode caber sem rolar. */
  podeCaber?: boolean;
  abrir(page: Page): Promise<unknown>;
}
const CENAS: Cena[] = [
  {
    nome: 'diálogo dos dias, sem rolar',
    computador: true,
    partes: '[data-testid="dialogo-dias"]',
    minimo: 3,
    async abrir(page) {
      await abrirLugares(page, {
        vazia: true,
        mais: (m, v) =>
          m.lugar(v, m.pessoas.get('ana')!, {
            id: 'curto',
            nome: 'Museu do Farol',
            mapsLink: barra('0x72:0x9'),
            dias: [D(8)],
            horario: 'Sa,Su 10:00-14:00',
          }),
      });
      await abrirDias(page, 'curto', D(8));
    },
  },
  {
    nome: 'diálogo dos dias, nome longo e 24 dias',
    computador: true,
    rola: true,
    partes: '[data-testid="dialogo-dias"]',
    minimo: 15,
    async abrir(page) {
      await abrirLugares(page, {
        vazia: true,
        // 22 dias; abre só no fim de semana. 2 e 5/03 ficam fora da viagem, também fechados.
        dataFim: D(28),
        mais: (m, v) =>
          m.lugar(v, m.pessoas.get('ana')!, {
            id: 'longo',
            nome: LONGO,
            mapsLink: barra('0x71:0x9'),
            dias: [D(8), D(13), '2027-03-02', '2027-03-05'],
            horario: 'Sa,Su 10:00-14:00',
          }),
      });
      await abrirDias(page, 'longo', D(8));
    },
  },
  {
    // P429: com a letra em 125%, o nome e o aviso deixam pouca altura para a lista.
    nome: 'diálogo dos dias, nome longo e 4 dias',
    computador: true,
    rola: true,
    podeCaber: true,
    partes: '[data-testid="dialogo-dias"]',
    minimo: 3,
    async abrir(page) {
      await abrirLugares(page, {
        vazia: true,
        mais: (m, v) =>
          m.lugar(v, m.pessoas.get('ana')!, {
            id: 'quatro',
            nome: LONGO,
            mapsLink: barra('0x74:0x9'),
            dias: [],
            horario: 'Sa,Su 10:00-14:00',
          }),
      });
      await abrirDias(page, 'quatro', VISITAR);
    },
  },
  ...TELAS.map((t) => ({
    nome: t.nome,
    computador: t.computador,
    partes: '[data-testid^="lugar-"], [data-testid="credito-osm"]',
    minimo: 11,
    abrir: (page: Page) => t.abrir(page, cheia([t.terca, t.aberto])),
  })),
];

/** Texto ou ícone sobre outro, cortado ou fora da tela, dentro de cada parte. */
const problemas = (page: Page, partes: string) =>
  page.evaluate((partes) => {
    const ruins = new Set<string>();
    /** O pedaço que se vê, sem o que está rolado para fora. */
    const visto = (r: DOMRect, e: Element) => {
      const { left: esquerda, right: direita } = r;
      let { top: topo, bottom: base } = r;
      for (let p: Element | null = e; p && p !== document.body; p = p.parentElement) {
        if (!/auto|scroll/.test(getComputedStyle(p).overflowY) || p.scrollHeight <= p.clientHeight) continue;
        const c = p.getBoundingClientRect();
        [topo, base] = [Math.max(topo, c.top), Math.min(base, c.bottom)];
      }
      return new DOMRect(esquerda, topo, direita - esquerda, base - topo);
    };
    let horarios = 0;
    const visiveis = [...document.querySelectorAll<HTMLElement>(partes)].filter((e) => e.getClientRects().length > 0);
    for (const parte of visiveis) {
      const onde = parte.dataset.testid!;
      const coisas: { o: string; r: DOMRect; no: Node }[] = [];
      const passo = document.createTreeWalker(parte, NodeFilter.SHOW_TEXT);
      while (passo.nextNode()) {
        const no = passo.currentNode;
        const e = no.parentElement!;
        const o = no.textContent!.trim().slice(0, 30);
        if (!o || e.closest('.so-leitor, svg, style, script')) continue;
        if (/^(fechado|aberto 24|\d+:\d\d–)/i.test(o)) horarios++;
        const faixa = document.createRange();
        faixa.selectNodeContents(no);
        for (const inteiro of faixa.getClientRects()) {
          const r = visto(inteiro, e);
          // DOMRect com altura negativa inverte topo e base: fica de fora.
          if (r.width > 1 && r.height > 1) coisas.push({ o: `"${o}"`, r, no });
        }
        for (let p: Element | null = e; p && p !== document.body; p = p.parentElement) {
          const c = getComputedStyle(p);
          if (/hidden|clip/.test(c.overflowX) && p.scrollWidth > p.clientWidth + 1)
            ruins.add(`${onde}: "${o}" cortado`);
          if (/hidden|clip/.test(c.overflowY) && p.scrollHeight > p.clientHeight + 2 && p !== document.documentElement)
            ruins.add(`${onde}: "${o}" cortado na altura`);
          if (p === parte) break;
        }
      }
      for (const e of parte.querySelectorAll('svg, input'))
        if (e.getClientRects().length > 0 && !e.closest('.so-leitor'))
          if (visto(e.getBoundingClientRect(), e).height > 1)
            coisas.push({ o: e.tagName.toLowerCase(), r: visto(e.getBoundingClientRect(), e), no: e });
      const p = parte.getBoundingClientRect();
      for (const [i, a] of coisas.entries()) {
        if (a.r.left < -0.5 || a.r.right > innerWidth + 0.5) ruins.add(`${onde}: ${a.o} fora da tela`);
        if (a.r.left < p.left - 0.5 || a.r.right > p.right + 0.5) ruins.add(`${onde}: ${a.o} fora da linha`);
        for (const b of coisas.slice(i + 1)) {
          // O mesmo texto em duas linhas; a marca desenhada sobre a caixa de marcar.
          if (a.no === b.no || (/^(svg|input)$/.test(a.o) && /^(svg|input)$/.test(b.o) && a.o !== b.o)) continue;
          const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
          const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          if (x > 1 && y > 1) ruins.add(`${onde}: ${a.o} sobre ${b.o} (${x.toFixed(1)} × ${y.toFixed(1)})`);
        }
      }
    }
    return { ruins: [...ruins], horarios };
  }, partes);

/** Desce a lista do diálogo quase uma altura; no fim, volta ao começo e diz que acabou. */
const rolarLista = (page: Page) =>
  dialogoDias(page).evaluate((dialogo) => {
    // A de dentro: com letra grande e nome longo, o diálogo inteiro também rola um pouco.
    const lista = [...dialogo.querySelectorAll('*')]
      .filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1)
      .at(-1);
    if (!lista) return false;
    const antes = lista.scrollTop;
    lista.scrollTop += lista.clientHeight * 0.8;
    if (lista.scrollTop > antes + 0.5) return true;
    lista.scrollTop = 0;
    return false;
  });

/** Cada texto, caixa e botão do diálogo, trazido à vista: o que ainda fica coberto ou fora da tela, em cima ou embaixo. */
const inalcancaveis = (page: Page) =>
  dialogoDias(page).evaluate((dialogo) => {
    const ruins: string[] = [];
    for (const e of dialogo.querySelectorAll<HTMLElement>('h2, legend, p, label, button')) {
      e.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      const r = e.getBoundingClientRect();
      for (const y of [r.top + 2, r.bottom - 2])
        if (!e.contains(document.elementFromPoint(r.left + r.width / 2, y)))
          ruins.push(`${e.tagName.toLowerCase()} "${e.textContent.trim().slice(0, 30)}" em ${Math.round(y)}`);
    }
    return ruins;
  });

async function conferir(page: Page, cena: Cena, letra = 100) {
  await cena.abrir(page);
  await page.evaluate((f) => {
    const raiz = document.documentElement;
    raiz.style.setProperty('font-size', `${parseFloat(getComputedStyle(raiz).fontSize) * f}px`, 'important');
  }, letra / 100);
  for (const tema of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: tema });
    await esperarParada(page);
    let alturas = 0;
    do {
      const { ruins, horarios } = await problemas(page, cena.partes);
      expect.soft(ruins, `${tema}, altura ${alturas}`).toEqual([]);
      expect(horarios, `${tema}: horários medidos`).toBeGreaterThanOrEqual(cena.minimo);
      alturas++;
    } while (cena.rola && (await rolarLista(page)));
    if (cena.rola && !cena.podeCaber) expect(alturas, 'a lista rolou até o fim').toBeGreaterThan(2);
    await conferirDentroDaTela(page, `${cena.nome}, ${tema}`);
    expect.soft((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);
    if (cena.rola) continue;
    const medidas = await (cena.computador ? contrastes : contrastesForaDaBarra)(page);
    expect
      .soft(medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`))
      .toEqual([]);
  }
  if (!cena.nome.startsWith('diálogo')) return;
  await expect(dialogoDias(page)).toBeVisible();
  await expect(dialogoDias(page).getByTestId('credito-osm')).toContainText('Horários podem mudar');
  expect(await inalcancaveis(page), 'tudo se alcança rolando').toEqual([]);
}

for (const cena of CENAS) {
  for (const letra of [100, 125])
    test(`C58: ${cena.nome}: na largura do iPhone, letra em ${letra}%: nada cortado nem sobreposto`, async ({
      page,
    }, info) => {
      test.skip(info.project.name === 'desktop', 'medido nas larguras do iPhone');
      const { width } = page.viewportSize()!;
      expect(width).toBe(info.project.name === 'iphone-pro' ? 393 : 440);
      await conferir(page, cena, letra);
    });

  if (cena.computador)
    test(`C58: ${cena.nome}: 899 px: nada cortado nem sobreposto`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'largura do computador');
      await page.setViewportSize({ width: 899, height: 1400 });
      await conferir(page, cena);
    });
}
