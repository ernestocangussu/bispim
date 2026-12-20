import { createHash, randomBytes } from 'node:crypto';
import type { Browser, BrowserContext, Page, Route } from '@playwright/test';

// I01 (C19, C20, C23): atraso sorteado nos servidores simulados, para uma corrida do teste ou do app aparecer no Mac, e
// não às vezes no CI. Desligado por padrão; o CI não usa.
//   E2E_ATRASO_MS=80 npx playwright test --project=iphone-pro
//   E2E_ATRASO_SEMENTE=<a impressa no início> repete os mesmos atrasos (com o mesmo --repeat-each).
// Vale para toda rota de /api instalada com `page.route` ou `context.route`, presente ou nova: quem instala é o `test`
// de helpers.ts, no navegador, e nenhum servidor simulado precisa chamar nada.

/** Lê E2E_ATRASO_MS: inteiro de 0 a 1000; vazia ou 0, desligado. Outro valor é erro. */
export function lerAtraso(valor: string | undefined): number {
  if (!valor) return 0;
  if (!/^(0|[1-9]\d{0,3})$/.test(valor) || Number(valor) > 1000)
    throw new Error('E2E_ATRASO_MS só aceita um inteiro de 0 a 1000. Nenhum teste foi executado.');
  return Number(valor);
}

/** Confere a variável e escolhe a semente, se faltar; os workers herdam as duas. Chame ao carregar a configuração. */
export function prepararAtraso(env: Record<string, string | undefined>): void {
  if (lerAtraso(env.E2E_ATRASO_MS) > 0) env.E2E_ATRASO_SEMENTE ||= randomBytes(4).toString('hex');
}

/** O que imprimir no início da execução; null com o atraso desligado. */
export function avisoDoAtraso(env: Record<string, string | undefined>): string | null {
  const maximo = lerAtraso(env.E2E_ATRASO_MS);
  return maximo > 0 ? `Atraso de 0 a ${maximo} ms na API simulada. E2E_ATRASO_SEMENTE=${env.E2E_ATRASO_SEMENTE}` : null;
}

export type Momento = 'chegada' | 'resposta';

/** Um inteiro de 0 a `maximo`, sempre o mesmo para as mesmas partes. */
export function sortear(maximo: number, ...partes: (string | number)[]): number {
  return createHash('sha256').update(JSON.stringify(partes)).digest().readUInt32BE(0) % (maximo + 1);
}

/**
 * Os atrasos de um teste. Cada um sai da semente, do teste, do pedido ("MÉTODO /caminho") e de quantos iguais já
 * houve; não depende da ordem entre pedidos diferentes, nem de qual worker roda o teste. Ids sorteados pelo teste
 * (UUID) contam como iguais, porque mudam a cada execução.
 */
export function sorteadorDoTeste(semente: string, teste: string, maximo: number) {
  const vezes = new Map<string, number>();
  return (pedido: string): Record<Momento, number> => {
    const chave = pedido.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, ':id');
    const n = (vezes.get(chave) ?? 0) + 1;
    vezes.set(chave, n);
    return {
      chegada: sortear(maximo, semente, teste, chave, n, 'chegada'),
      resposta: sortear(maximo, semente, teste, chave, n, 'resposta'),
    };
  };
}

type Sorteador = (pedido: string) => Record<Momento, number>;
const esperar = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/**
 * Atrasa todo servidor simulado do contexto e das páginas dele: uma espera antes de a primeira rota receber o pedido
 * (e, portanto, de o simulado o registrar) e outra antes de responder ou derrubar. Entre as duas não há espera.
 */
export function atrasarContexto(ctx: BrowserContext, sortearPara: Sorteador): void {
  const vistas = new WeakSet<Route>();
  const chegar = async (rota: Route) => {
    const { pathname } = new URL(rota.request().url());
    // Uma rota pode passar o pedido à seguinte (fallback): só a primeira espera.
    if (!pathname.startsWith('/api/') || vistas.has(rota)) return;
    vistas.add(rota);
    const { chegada, resposta } = sortearPara(`${rota.request().method()} ${pathname}`);
    for (const nome of ['fulfill', 'abort'] as const) {
      const original = rota[nome].bind(rota) as (...a: unknown[]) => Promise<void>;
      rota[nome] = async (...a: unknown[]) => {
        await esperar(resposta);
        return original(...a);
      };
    }
    await esperar(chegada);
  };
  const envolver = (alvo: BrowserContext | Page) => {
    const original = alvo.route.bind(alvo);
    alvo.route = (padrao, tratar, opcoes) =>
      original(
        padrao,
        async (rota, req) => {
          await chegar(rota);
          return tratar(rota, req) as Promise<void>;
        },
        opcoes,
      );
  };
  envolver(ctx);
  ctx.pages().forEach(envolver);
  ctx.on('page', envolver);
}

/** Todo contexto novo do navegador nasce com o atraso. `sorteador`: o do teste em curso, ou null para não atrasar. */
export function atrasarNavegador(navegador: Browser, sorteador: () => Sorteador | null): void {
  const original = navegador.newContext.bind(navegador);
  navegador.newContext = async (opcoes) => {
    const ctx = await original(opcoes);
    const s = sorteador();
    if (s) atrasarContexto(ctx, s);
    return ctx;
  };
}
