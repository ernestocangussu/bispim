import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect } from './helpers';
import { abrirConta, esperarParada } from './f16-navegar';

/** Servidor com o build do ambiente de teste (script e2e:server:teste). Não existe com BASE_URL definido. */
export const ORIGEM_TESTE = 'http://localhost:8788';
export const TEM_SERVIDOR_TESTE = !process.env.BASE_URL;

/** Token no formato certo, mas desconhecido: basta para a tela mostrar o formulário de cadastro. */
const tokenDesconhecido = () => randomBytes(32).toString('base64url');

/** Estados da tela em que a faixa é conferida, com os controles que cada um mostra. */
export const ESTADOS: { nome: string; controles: string[]; abrir(page: Page): Promise<void> }[] = [
  {
    nome: 'sem convite',
    controles: ['entrar'],
    async abrir(page) {
      await page.goto(`${ORIGEM_TESTE}/`);
      await expect(page.getByTestId('sem-convite')).toBeVisible();
    },
  },
  {
    nome: 'com ?convite=',
    controles: ['campo-nome', 'criar-conta', 'entrar'],
    async abrir(page) {
      await page.goto(`${ORIGEM_TESTE}/?convite=${tokenDesconhecido()}`);
      await expect(page.getByTestId('campo-nome')).toBeVisible();
    },
  },
  {
    nome: 'conectado, com nome de 40 caracteres',
    controles: ['abrir-conta'],
    async abrir(page) {
      const nome = 'W'.repeat(40);
      await page.route('**/api/me', (r) => r.fulfill({ status: 200, json: { id: 'id-de-teste', nome } }));
      // F14: quem está conectado vê a lista de viagens em `/`.
      await page.route('**/api/viagens', (r) => r.fulfill({ status: 200, json: [] }));
      await page.goto(`${ORIGEM_TESTE}/`);
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
    },
  },
  {
    // F16: Sair fica na folha da conta.
    nome: 'conectado, com a conta aberta e nome de 40 caracteres',
    controles: ['sair'],
    async abrir(page) {
      await ESTADOS.find((e) => e.controles.includes('abrir-conta'))!.abrir(page);
      await abrirConta(page);
    },
  },
];

const CONTROLES = 'button, input, select, textarea, a[href], [role="button"]';

/** Rola tudo o que rola (a página e áreas internas) para a fração dada. */
export const rolar = (page: Page, fracao: number) =>
  page.evaluate((f) => {
    for (const e of [document.scrollingElement!, ...document.querySelectorAll('*')])
      if (e.scrollHeight > e.clientHeight) e.scrollTop = (e.scrollHeight - e.clientHeight) * f;
  }, fracao);

/**
 * Extremos dos elementos com data-testid que aparecem, com a tela rolada até a fração pedida. Ficam de fora os sem
 * tamanho, os recortados por inteiro (`clip-path: inset(50%)`: é como a F16 deixa o `status` só para o leitor de tela)
 * e as caixas das camadas (`dialog`), cujo fundo vai até a borda: mede-se o que há dentro delas.
 */
export async function extremos(page: Page, fracao: number) {
  // Se o tamanho da tela acabou de mudar, espera ela se redesenhar.
  await page.evaluate(
    () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 50)))),
  );
  await esperarParada(page);
  await rolar(page, fracao);
  return page.evaluate(() => {
    const FUNDOS = '[data-testid="painel-reserva"], [data-testid="painel-reserva"] [data-testid="form-reserva"]';
    const recortado = (e: Element | null): boolean =>
      !!e && (getComputedStyle(e).clipPath === 'inset(50%)' || recortado(e.parentElement));
    const rs = [...document.querySelectorAll('[data-testid]')]
      // O painel da reserva (F16, PR 3d) e o formulário dentro dele são fundos que vão até as bordas: contam os controles e
      // os textos dentro deles.
      .filter((e) => !(e instanceof HTMLDialogElement) && !e.matches(FUNDOS) && !recortado(e))
      .map((e) => {
        if (!/^faixa-\d/.test((e as HTMLElement).dataset.testid!)) return e.getBoundingClientRect();
        // Um dia da faixa do Roteiro, que rola de lado de propósito (F16, 2c, item 11): vale a área que rola.
        let area = e.parentElement;
        while (area && !(/auto|scroll/.test(getComputedStyle(area).overflowX) && area.scrollWidth > area.clientWidth))
          area = area.parentElement;
        return (area ?? e).getBoundingClientRect();
      })
      .filter((r) => r.width > 0 && r.height > 0);
    return {
      // A rolagem para em pixel inteiro: arredonda a fração que sobra.
      topo: Math.round(Math.min(...rs.map((r) => r.top))),
      base: Math.round(Math.max(...rs.map((r) => r.bottom))),
      esquerda: Math.round(Math.min(...rs.map((r) => r.left))),
      direita: Math.round(Math.max(...rs.map((r) => r.right))),
    };
  });
}

/**
 * Controles que a faixa cobre. Cruzar retângulos não basta: um controle cortado pela área que rola tem um
 * retângulo que passa por trás da faixa sem estar lá. Por isso, nos pontos do cruzamento, pergunta ao navegador
 * (elementsFromPoint, que respeita o corte) se o controle está mesmo ali. Um controle dentro de um diálogo modal (F16)
 * fica por cima da faixa: ela não o cobre.
 */
export const sobreposicoes = (page: Page) =>
  page.evaluate((seletor) => {
    const faixa = document.querySelector('[data-testid="faixa-teste"]')!;
    const f = faixa.getBoundingClientRect();
    const visiveis = [...document.querySelectorAll(seletor)].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
    });
    const sobrepostos = visiveis
      .filter((e) => {
        if (e.closest('dialog:modal') && !faixa.closest('dialog:modal')) return false;
        const r = e.getBoundingClientRect();
        const [x0, x1] = [Math.max(r.left, f.left), Math.min(r.right, f.right)];
        const [y0, y1] = [Math.max(r.top, f.top), Math.min(r.bottom, f.bottom)];
        if (x1 <= x0 || y1 <= y0) return false;
        return [0.1, 0.5, 0.9].some((fx) =>
          [0.1, 0.5, 0.9].some((fy) =>
            document.elementsFromPoint(x0 + (x1 - x0) * fx, y0 + (y1 - y0) * fy).some((x) => e === x || e.contains(x)),
          ),
        );
      })
      .map((e) => e.getAttribute('data-testid') ?? e.outerHTML.slice(0, 80));
    return { total: visiveis.length, sobrepostos };
  }, CONTROLES);

/** C8: em três posições de rolagem, a faixa está inteira na tela e não encosta em nenhum controle. */
export async function conferirFaixa(page: Page, controles: string[]): Promise<void> {
  const faixa = page.getByTestId('faixa-teste');
  const vp = page.viewportSize()!;
  for (const fracao of [0, 0.5, 1]) {
    await rolar(page, fracao);
    const onde = `tela ${vp.width}x${vp.height}, rolagem ${fracao * 100}%`;
    await expect(faixa, onde).toBeVisible();
    await expect(faixa, onde).toBeInViewport({ ratio: 1 });
    const s = await sobreposicoes(page);
    expect(s.total, onde).toBeGreaterThanOrEqual(controles.length);
    expect(s.sobrepostos, `controles embaixo da faixa (${onde})`).toEqual([]);
  }
  // Cada controle pode ser trazido à tela e recebe o toque no centro. trial: confere sem tocar.
  for (const id of controles) await page.getByTestId(id).click({ trial: true, timeout: 5_000 });
}
