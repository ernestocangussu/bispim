import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect } from './helpers';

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
    controles: ['sair'],
    async abrir(page) {
      const nome = 'W'.repeat(40);
      await page.route('**/api/me', (r) => r.fulfill({ status: 200, json: { id: 'id-de-teste', nome } }));
      // F14: quem está conectado vê a lista de viagens em `/`.
      await page.route('**/api/viagens', (r) => r.fulfill({ status: 200, json: [] }));
      await page.goto(`${ORIGEM_TESTE}/`);
      await expect(page.getByTestId('status')).toHaveText(`Conectado como ${nome}`);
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
 * Controles que a faixa cobre. Cruzar retângulos não basta: um controle cortado pela área que rola tem um
 * retângulo que passa por trás da faixa sem estar lá. Por isso, nos pontos do cruzamento, pergunta ao navegador
 * (elementsFromPoint, que respeita o corte) se o controle está mesmo ali.
 */
export const sobreposicoes = (page: Page) =>
  page.evaluate((seletor) => {
    const f = document.querySelector('[data-testid="faixa-teste"]')!.getBoundingClientRect();
    const visiveis = [...document.querySelectorAll(seletor)].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
    });
    const sobrepostos = visiveis
      .filter((e) => {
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
