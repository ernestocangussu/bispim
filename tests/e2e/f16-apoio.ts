import type { Locator, Page } from '@playwright/test';
import { expect } from './helpers';
import type { Mundo, Pessoa, Resp } from './f14-tela-apoio';
import { esperarAcaoAcabar, esperarParada } from './f16-navegar';

// F16, PR 1: peças dos testes do redesenho, com a API simulada.

/** "Hoje" dos testes com data fixa: 15/06/2027, meio-dia em São Paulo. */
export const AGORA = new Date('2027-06-15T12:00:00-03:00');
export const DATAS = {
  passada: { dataInicio: '2027-05-01', dataFim: '2027-05-10' },
  andamento: { dataInicio: '2027-06-10', dataFim: '2027-06-20' },
  proxima: { dataInicio: '2027-07-01', dataFim: '2027-07-10' },
  distante: { dataInicio: '2027-09-01', dataFim: '2027-09-10' },
} as const;

/** Ana com uma viagem só dela em cada situação pedida; o id é o nome da situação. */
export function viagensDe(m: Mundo, quais: (keyof typeof DATAS)[]): Pessoa {
  const ana = m.pessoa('Ana');
  for (const q of quais) m.viagem({ id: q, nome: `Viagem ${q}`, criador: ana, ...DATAS[q] });
  m.entrarComo(ana);
  return ana;
}

export interface Recuperacao {
  temCodigo: boolean;
  /** Respostas a dar, em ordem, no lugar de gerar o código (null: sem rede). */
  falhas: Resp[];
  geracoes: number;
}
export const CODIGO = 'ABCD-EFGH-JKMN-PQRS';

/** Situação do código e geração dele. Chame depois de instalar a API simulada. */
export async function recuperacaoSimulada(page: Page, temCodigo = false): Promise<Recuperacao> {
  const s: Recuperacao = { temCodigo, falhas: [], geracoes: 0 };
  await page.route('**/api/recuperacao', (r) =>
    r.fulfill({
      status: 200,
      json: { temCodigo: s.temCodigo, criadoEm: s.temCodigo ? Date.now() : null, recuperadaEm: null },
    }),
  );
  await page.route('**/api/recuperacao/codigo', (r) => {
    s.geracoes++;
    const falha = s.falhas.shift();
    if (falha === null) return r.abort('internetdisconnected');
    if (falha) return r.fulfill({ status: falha.status, json: falha.json });
    s.temCodigo = true;
    return r.fulfill({ status: 201, json: { codigo: CODIGO } });
  });
  return s;
}

/**
 * Em "Sua conta": gera o código e espera a ação acabar. Nos primeiros milissegundos com o código na tela, a folha ainda
 * está ocupada e ignora o Esc (o código não se perde); nenhuma pessoa é tão rápida, mas o teste é.
 */
export async function gerarNaFolha(page: Page): Promise<void> {
  await page.getByTestId('gerar-codigo').click();
  await expect(page.getByTestId('codigo')).toBeVisible();
  await esperarAcaoAcabar(page);
  await page.waitForTimeout(250);
}

/** Confere que o texto inteiro está na tela e que nada o cobre: em 9 pontos dele, o elemento do topo é o próprio. */
export async function descoberto(alvo: Locator, rotulo: string): Promise<void> {
  await expect(alvo, rotulo).toBeVisible();
  await expect
    .poll(
      () =>
        alvo.evaluate((e) => {
          const r = e.getBoundingClientRect();
          const ruins: string[] = [];
          for (const fx of [0.05, 0.5, 0.95])
            for (const fy of [0.1, 0.5, 0.9]) {
              const [x, y] = [r.left + r.width * fx, r.top + r.height * fy];
              if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) {
                ruins.push(`(${Math.round(x)},${Math.round(y)}) fora da tela`);
                continue;
              }
              const topo = document.elementFromPoint(x, y);
              // Canto arredondado ou margem do próprio cartão da mensagem: vale o que contém só ela.
              if (topo && (e === topo || e.contains(topo))) continue;
              const t = topo as HTMLElement | null;
              ruins.push(`(${Math.round(x)},${Math.round(y)}) ${t?.dataset.testid ?? t?.tagName ?? 'nada'}`);
            }
          return ruins;
        }),
      { message: `${rotulo}: pontos cobertos` },
    )
    .toEqual([]);
}

/** Confere que o meio de um controle (redondo ou não) está na tela e recebe o toque: em 5 pontos, o topo é o próprio. */
export async function alcancavel(alvo: Locator, rotulo: string): Promise<void> {
  await expect(alvo, rotulo).toBeVisible();
  await expect
    .poll(
      () =>
        alvo.evaluate((e) => {
          const r = e.getBoundingClientRect();
          return [
            [0.5, 0.5],
            [0.25, 0.5],
            [0.75, 0.5],
            [0.5, 0.2],
            [0.5, 0.8],
          ].flatMap(([fx, fy]) => {
            const [x, y] = [r.left + r.width * fx!, r.top + r.height * fy!];
            const topo = x < 0 || y < 0 || x > innerWidth || y > innerHeight ? null : document.elementFromPoint(x, y);
            if (topo && (e === topo || e.contains(topo))) return [];
            const t = topo as HTMLElement | null;
            return [`(${Math.round(x)},${Math.round(y)}) ${t?.dataset.testid ?? t?.tagName ?? 'fora da tela'}`];
          });
        }),
      { message: `${rotulo}: pontos cobertos` },
    )
    .toEqual([]);
}

/**
 * Posição da rolagem da tela da viagem: no iPhone quem rola é uma área interna, e não a página. `para`: rola antes, até
 * essa posição (ou até o fim, com Infinity). Lança erro se nada rola, para uma medida de rolagem nunca passar à toa.
 */
export async function rolagem(page: Page, para?: number): Promise<number> {
  return page.evaluate((para) => {
    const rola = (e: Element) =>
      e === document.scrollingElement || ['auto', 'scroll'].includes(getComputedStyle(e).overflowY);
    const area = [document.scrollingElement!, ...document.querySelectorAll('body *')]
      .filter((e) => !e.closest('dialog') && rola(e) && e.scrollHeight > e.clientHeight + 20)
      .sort((a, b) => b.scrollHeight - b.clientHeight - (a.scrollHeight - a.clientHeight))[0];
    if (!area) throw new Error('nada rola nesta tela');
    if (para !== undefined) area.scrollTop = Math.min(para, area.scrollHeight);
    return Math.round(area.scrollTop);
  }, para ?? undefined);
}

/** Sai do app e volta a ele (troca de aplicativo no iPhone; troca de aba ou de janela no computador). */
export async function irEVoltar(page: Page, enquantoFora: () => Promise<void>): Promise<void> {
  const mudar = (estado: 'hidden' | 'visible') =>
    page.evaluate((estado) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => estado === 'hidden' });
      if (estado === 'hidden') window.dispatchEvent(new Event('blur'));
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      if (estado === 'visible') window.dispatchEvent(new Event('focus'));
    }, estado);
  await mudar('hidden');
  await enquantoFora();
  await mudar('visible');
}

/**
 * Largura da alça no alto de uma folha, pelos pixels: 0 se não há. Procura, nos primeiros 20 px da folha, um traço no
 * meio, de cor diferente da folha. O pseudo-elemento ou a marcação usada não importam.
 */
export async function larguraDaAlca(folha: Locator): Promise<number> {
  const page = folha.page();
  await esperarParada(page);
  const alto = await folha.evaluate((d) => {
    // A caixa pintada: a primeira, de cima para baixo, com fundo próprio.
    const c = [d, ...d.querySelectorAll('*')].find(
      (e) => !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(e).backgroundColor),
    )!;
    const r = c.getBoundingClientRect();
    return { meio: r.left + r.width / 2, topo: r.top };
  });
  const clip = { x: Math.round(alto.meio) - 60, y: Math.round(alto.topo) + 2, width: 120, height: 18 };
  const foto = (await page.screenshot({ clip, scale: 'css', animations: 'disabled' })).toString('base64');
  // Numa página limpa: a CSP do app não deixa ler a imagem.
  const limpa = await page.context().newPage();
  try {
    return await limpa.evaluate(async (foto) => {
      const bytes = Uint8Array.from(atob(foto), (c) => c.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
      g.drawImage(img, 0, 0);
      let maior = 0;
      for (let y = 0; y < img.height; y++) {
        const d = g.getImageData(0, y, img.width, 1).data;
        const difere = (x: number) => [0, 1, 2].some((k) => Math.abs(d[4 * x + k]! - d[k]!) > 12);
        const meio = Math.floor(img.width / 2);
        if (!difere(meio)) continue;
        let [a, b] = [meio, meio];
        while (a > 0 && difere(a - 1)) a--;
        while (b < img.width - 1 && difere(b + 1)) b++;
        maior = Math.max(maior, b - a + 1);
      }
      return maior;
    }, foto);
  } finally {
    await limpa.close();
  }
}
