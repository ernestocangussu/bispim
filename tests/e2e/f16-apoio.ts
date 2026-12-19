import type { Locator, Page } from '@playwright/test';
import { expect } from './helpers';
import type { Mundo, Pessoa, Resp } from './f14-tela-apoio';
import { esperarAcaoAcabar } from './f16-navegar';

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
