import type { BrowserContext, Page } from '@playwright/test';
import { expect } from './helpers';

// F20, PR 3b: o menu de compartilhar do aparelho, simulado. O WebKit do Mac tem o de verdade, e o Chromium não tem: nos dois,
// `share` e `canShare` são trocados antes de a página carregar, para o menu do macOS nunca abrir.

/** O que `share` responde: a pessoa escolheu um destino, cancelou, o sistema recusou, ou o menu continua aberto. */
export type Resposta = 'escolheu' | 'AbortError' | 'NotAllowedError' | 'pendente';
export type Aceita = 'aceita' | 'recusa' | 'sem canShare' | 'sem share nem canShare';

export interface Chamada {
  /** O que foi entregue ao menu (`files` e nada mais). */
  campos: string[];
  arquivos: { nome: string; tipo: string; sha: string }[];
  /** O toque ainda valia quando o menu foi pedido; null se o motor não diz. */
  toqueValia: boolean | null;
}
interface Simulado {
  resposta: Resposta;
  chamadas: Promise<Chamada>[];
  rejeitar: ((e: DOMException) => void)[];
}
type Janela = { __menu: Simulado };

/** Chame antes de abrir a página. */
export async function simularMenu(ctx: BrowserContext, aceita: Aceita = 'aceita'): Promise<void> {
  await ctx.addInitScript((aceita) => {
    const menu: Simulado = { resposta: 'escolheu', chamadas: [], rejeitar: [] };
    (window as unknown as Janela).__menu = menu;
    const trocar = (nome: string, value: unknown) =>
      Object.defineProperty(navigator, nome, { configurable: true, value });
    const canShare = (d?: ShareData) => aceita === 'aceita' && d?.files?.length === 1 && d.files[0] instanceof File;
    const share = (d: ShareData) => {
      const toqueValia =
        (navigator as unknown as { userActivation?: { isActive: boolean } }).userActivation?.isActive ?? null;
      menu.chamadas.push(
        Promise.all(
          (d.files ?? []).map(async (f) => ({
            nome: f.name,
            tipo: f.type,
            sha: [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))]
              .map((x) => x.toString(16).padStart(2, '0'))
              .join(''),
          })),
        ).then((arquivos) => ({ campos: Object.keys(d), arquivos, toqueValia })),
      );
      if (menu.resposta === 'escolheu') return Promise.resolve();
      if (menu.resposta !== 'pendente') return Promise.reject(new DOMException('simulado', menu.resposta));
      return new Promise<void>((_, erro) => menu.rejeitar.push(erro));
    };
    trocar('canShare', aceita.startsWith('sem') ? undefined : canShare);
    trocar('share', aceita === 'sem share nem canShare' ? undefined : share);
  }, aceita);
}

export const responder = (page: Page, resposta: Resposta) =>
  page.evaluate((r) => void ((window as unknown as Janela).__menu.resposta = r), resposta);
/** O menu que estava aberto acaba com este erro. */
export const rejeitarPendente = (page: Page, nome: string) =>
  page.evaluate((nome) => {
    const r = (window as unknown as Janela).__menu.rejeitar.shift();
    if (!r) throw new Error('nenhum menu aberto');
    r(new DOMException('simulado', nome));
  }, nome);
export const chamadas = (page: Page): Promise<Chamada[]> =>
  page.evaluate(() => Promise.all((window as unknown as Janela).__menu.chamadas));
/** Quantas vezes o menu foi pedido. */
export const menus = (page: Page, n: number, onde = 'menus abertos') =>
  expect.poll(() => page.evaluate(() => (window as unknown as Janela).__menu.chamadas.length), onde).toBe(n);

export const botaoCompartilhar = (page: Page) => page.getByTestId('compartilhar-anexo');
export const erroAoCompartilhar = (page: Page) => page.getByText('Não foi possível compartilhar');
