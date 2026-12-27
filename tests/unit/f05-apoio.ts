import { env } from 'cloudflare:test';
import { expect, vi } from 'vitest';
import type { Resposta } from './aparelho';
import { exigir, pessoa, V, viaApp, type Env } from './f03-apoio';
import { entrarPor, foto, type Pessoa } from './f14-apoio';

// Apoio dos testes de API da F05 (gastos), pela seção Interface da spec, tratando o Worker como caixa-preta. O câmbio é um
// espião no fetch do isolado (o Worker roda no mesmo), que recusa qualquer outro endereço. Tudo inventado.

export const FRANKFURTER = 'http://frankfurter.falso.test';
export type Moeda = 'GBP' | 'EUR' | 'BRL';
export interface Gasto {
  id: string;
  criadoPor: string;
  pagador: string;
  descricao: string;
  dia: string;
  moeda: Moeda;
  valor: number;
  moedaTotal: Moeda;
  total: number;
  taxaDia: string | null;
  informado: boolean;
  rev: number;
  criadoEm: number;
  partes: Record<string, number>;
  excluido: { por: string; em: number } | null;
  editado: boolean;
}
/** O gasto como fica guardado numa versão (`gasto_versao.dados`). */
export type Dados = Pick<
  Gasto,
  'pagador' | 'descricao' | 'dia' | 'moeda' | 'valor' | 'moedaTotal' | 'total' | 'taxaDia' | 'informado' | 'partes'
>;
export interface Versao {
  rev: number;
  acao: 'editou' | 'excluiu' | 'restaurou';
  por: string;
  em: number;
  antes: Dados | null;
  depois: Dados | null;
}
export interface Versoes {
  pessoas: { id: string; nome: string }[];
  versoes: Versao[];
}
export interface Tirado {
  gastoId: string;
  por: string;
  porNome: string;
  em: number;
  descricao: string;
  dia: string;
  moeda: Moeda;
  total: number;
  pagou: boolean;
  parte: number | null;
}
export interface Acerto {
  id: string;
  de: string;
  para: string;
  moeda: Moeda;
  valor: number;
  dia: string;
  criadoPor: string;
  criadoEm: number;
  cancelado: { por: string; em: number } | null;
}
export interface Lista {
  moeda: Moeda | null;
  pessoas: { id: string; nome: string; ativo: boolean }[];
  gastos: Gasto[];
  acertos: Acerto[];
  tirados: Tirado[];
}

/** O dia, em UTC, a `n` dias de hoje. */
export const dia = (n = 0) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

// ---------- Câmbio falso ----------
export interface Cotacao {
  date: string;
  GBP: number;
  BRL: number;
}
type Responder = (dia: string, sinal: AbortSignal | null) => unknown;
/** Responde por `GET /v1/{dia}`; `responder` devolve {date, GBP, BRL}, uma Response, ou lança. Devolve os pedidos. */
export function cambio(responder: Responder = (d) => ({ date: d, GBP: 0.83718, BRL: 6.12345 })): URL[] {
  const pedidos: URL[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada, init) => {
    const req = new Request(entrada as RequestInfo, init);
    const url = new URL(req.url);
    if (url.origin !== FRANKFURTER) throw new Error(`pedido para fora: ${url.origin}`);
    pedidos.push(url);
    const r = await responder(url.pathname.split('/').at(-1)!, init?.signal ?? req.signal);
    if (r instanceof Response) return r;
    const { date, ...rates } = r as Cotacao;
    return Response.json({ amount: 1, base: 'EUR', date, rates });
  });
  return pedidos;
}
/** Cotação já gravada; sem `taxaDia`, publicada no próprio dia. */
export const gravarCotacao = (d: string, gbpE6 = 837_180, brlE6 = 6_123_450, taxaDia = d) =>
  env.DB.prepare('INSERT INTO cotacao (dia, gbp_e6, brl_e6, taxa_dia, lida_em) VALUES (?, ?, ?, ?, ?)')
    .bind(d, gbpE6, brlE6, taxaDia, Date.now())
    .run();
export const cotacoes = async () =>
  (await env.DB.prepare('SELECT * FROM cotacao ORDER BY dia').all<Record<string, unknown>>()).results;

// ---------- Rotas ----------
export const G = (viagem: string, gasto?: string) => `${V(viagem)}/gastos${gasto === undefined ? '' : `/${gasto}`}`;

/** Corpo do POST: £10,00 pagos por `quem`, divididos entre `pessoas`, sem conversão, com o que faltar no padrão. */
export function corpo(quem: Pessoa, pessoas: Pessoa[], extra: Record<string, unknown> = {}) {
  const valor = (extra.valor as number | undefined) ?? 1000;
  return {
    id: crypto.randomUUID() as string,
    descricao: 'Jantar inventado',
    dia: dia(),
    moeda: 'GBP',
    valor,
    pagador: quem.id,
    pessoas: pessoas.map((p) => p.id),
    moedaGrupo: 'GBP',
    total: valor,
    informado: false,
    ...extra,
  };
}
export const postar = (p: Pessoa, viagem: string, c: unknown) => p.pedir('POST', G(viagem), c);
/** Lança e exige 201. */
export async function lancar(
  p: Pessoa,
  viagem: string,
  pessoas: Pessoa[],
  extra: Record<string, unknown> = {},
): Promise<Gasto> {
  const r = await postar(p, viagem, corpo(p, pessoas, extra));
  exigir(r, 201);
  return r.json!.gasto as Gasto;
}
export const apagar = (p: Pessoa, viagem: string, gasto: string, rev: unknown = 1) =>
  p.pedir('DELETE', G(viagem, gasto), { rev });
/** Corpo do PUT que deixa o gasto como está (`pessoas` são as da divisão), com o que mudar em `extra`. */
export function corpoDe(g: Gasto, extra: Record<string, unknown> = {}) {
  const { descricao, dia: d, moeda, valor, pagador, partes, moedaTotal, total, informado, rev } = g;
  return {
    ...{ descricao, dia: d, moeda, valor, pagador, pessoas: Object.keys(partes) },
    ...{ moedaGrupo: moedaTotal, total, informado, rev, ...extra },
  };
}
export const mudar = (p: Pessoa, viagem: string, gasto: string, c: unknown) => p.pedir('PUT', G(viagem, gasto), c);
/** Edita e exige 200. */
export async function editar(p: Pessoa, viagem: string, g: Gasto, extra: Record<string, unknown> = {}): Promise<Gasto> {
  const r = await mudar(p, viagem, g.id, corpoDe(g, extra));
  exigir(r, 200);
  return r.json!.gasto as Gasto;
}
export const voltar = (p: Pessoa, viagem: string, gasto: string, rev: unknown) =>
  p.pedir('POST', `${G(viagem, gasto)}/restaurar`, { rev });
export const pedirVersoes = (p: Pessoa, viagem: string, gasto: string) => p.pedir('GET', `${G(viagem, gasto)}/versoes`);
export async function versoes(p: Pessoa, viagem: string, gasto: string): Promise<Versoes> {
  const r = await pedirVersoes(p, viagem, gasto);
  exigir(r, 200);
  return r.json as unknown as Versoes;
}
/** O gasto de agora, como a pessoa o lê. */
export const umGasto = async (p: Pessoa, viagem: string, id: string) =>
  (await ler(p, viagem)).gastos.find((g) => g.id === id)!;
export async function ler(p: Pessoa, viagem: string): Promise<Lista> {
  const r = await p.pedir('GET', G(viagem));
  exigir(r, 200);
  return r.json as unknown as Lista;
}

// ---------- Banco ----------
const tudo = async (sql: string) => (await env.DB.prepare(sql).all<Record<string, unknown>>()).results;
export const estado = async () => ({
  ...(await foto()),
  gasto: await tudo('SELECT * FROM gasto ORDER BY id'),
  parte: await tudo('SELECT * FROM gasto_parte ORDER BY gasto_id, user_id'),
  versao: await tudo('SELECT * FROM gasto_versao ORDER BY gasto_id, rev'),
  acerto: await tudo('SELECT * FROM acerto ORDER BY id'),
  cotacao: await cotacoes(),
});
/** Executa e exige que nada tenha mudado no banco. */
export async function nadaMuda(fn: () => Promise<Resposta>, rotulo = ''): Promise<Resposta> {
  const antes = await estado();
  const r = await fn();
  expect(await estado(), `${rotulo} alterou o banco (resposta ${r.status})`).toEqual(antes);
  return r;
}
export const noBanco = async (viagem: string) =>
  (
    await env.DB.prepare('SELECT * FROM gasto WHERE viagem_id = ? ORDER BY id')
      .bind(viagem)
      .all<Record<string, unknown>>()
  ).results;

export const versoesNoBanco = async (gasto: string) =>
  (
    await env.DB.prepare('SELECT * FROM gasto_versao WHERE gasto_id = ? ORDER BY rev')
      .bind(gasto)
      .all<{ rev: number; acao: string; por: string; em: number; dados: string }>()
  ).results;
/**
 * O histórico inteiro de um gasto criado e mudado pela API: uma versão por mudança, de 1 até a `rev` de agora menos 1, e em
 * cada uma as partes somam o total dela (nunca o total de uma edição com as partes de outra).
 */
export async function historicoInteiro(gasto: string, rotulo = ''): Promise<string[]> {
  const agora = await env.DB.prepare('SELECT rev FROM gasto WHERE id = ?').bind(gasto).first<{ rev: number }>();
  const linhas = await versoesNoBanco(gasto);
  expect(
    linhas.map((v) => v.rev),
    `${rotulo}: uma versão por mudança`,
  ).toEqual(Array.from({ length: agora!.rev - 1 }, (_, i) => i + 1));
  for (const v of linhas) {
    const d = JSON.parse(v.dados) as Dados;
    expect(
      Object.values(d.partes).reduce((a, b) => a + b, 0),
      `${rotulo}: partes da versão ${v.rev}`,
    ).toBe(d.total);
  }
  return linhas.map((v) => v.acao);
}

/**
 * O que vale sempre, depois de qualquer ordem: a soma das partes é o total, e os gastos divididos e os acertos valendo
 * estão todos na mesma moeda, que é a da viagem. Devolve a moeda dita pela API.
 */
export async function coerente(p: Pessoa, viagem: string, rotulo = ''): Promise<Moeda | null> {
  const { results } = await env.DB.prepare(
    `SELECT g.id, g.moeda_total, g.total, g.excluido_em, COALESCE(SUM(p.valor), -1) AS soma,
       SUM(CASE WHEN p.user_id <> g.pagador_id THEN 1 ELSE 0 END) AS outros
     FROM gasto g LEFT JOIN gasto_parte p ON p.gasto_id = g.id WHERE g.viagem_id = ? GROUP BY g.id`,
  )
    .bind(viagem)
    .all<{ id: string; moeda_total: Moeda; total: number; excluido_em: number | null; soma: number; outros: number }>();
  for (const g of results) expect(g.soma, `${rotulo}: soma das partes de ${g.id}`).toBe(g.total);
  const acertos = await env.DB.prepare('SELECT moeda FROM acerto WHERE viagem_id = ? AND cancelado_em IS NULL')
    .bind(viagem)
    .all<{ moeda: Moeda }>();
  const divididos = results.filter((g) => g.excluido_em === null && g.outros > 0).map((g) => g.moeda_total);
  const moedas = [...new Set([...divididos, ...acertos.results.map((a) => a.moeda)])];
  expect(moedas.length, `${rotulo}: moedas dos divididos e dos acertos: ${moedas.join()}`).toBeLessThanOrEqual(1);
  const { moeda } = await ler(p, viagem);
  expect(moeda, `${rotulo}: moeda da viagem`).toBe(moedas[0] ?? null);
  return moeda;
}

// ---------- Cena ----------
export interface Cena {
  viagem: string;
  ana: Pessoa;
  beto: Pessoa;
  caio: Pessoa;
  duda: Pessoa;
}
/** Viagem criada pela Ana, com Beto, Caio e Duda. */
export async function cena(): Promise<Cena> {
  const ana = await pessoa('Ana');
  const viagem = await ana.criarViagem('Praia');
  const entrar = async (nome: string) => entrarPor(ana, viagem, await pessoa(nome));
  return { viagem, ana, beto: await entrar('Beto'), caio: await entrar('Caio'), duda: await entrar('Duda') };
}
/** Viagem da Ana só com o Beto. */
export async function dupla() {
  const ana = await pessoa('Ana');
  const viagem = await ana.criarViagem('Praia');
  return { viagem, ana, beto: await entrarPor(ana, viagem, await pessoa('Beto')) };
}
export async function sair(viagem: string, ...quem: Pessoa[]) {
  for (const p of quem) exigir(await p.sair(viagem), 204);
}

// ---------- Ordem forçada ----------
/**
 * O `env` com um banco que roda `acao` uma vez, inteira, logo antes da n-ésima ida ao banco do pedido. Serve para pôr
 * outro pedido em cada ponto do meio de um pedido. `idas()`: quantas houve.
 */
export function comNoMeio(n: number, acao: () => Promise<void>): { e: Env; idas: () => number } {
  const real = env.DB;
  const reais = new WeakMap<object, D1PreparedStatement>();
  let idas = 0;
  const passar = async () => {
    if (++idas === n) await acao();
  };
  const embrulhar = (s: D1PreparedStatement): D1PreparedStatement => {
    const depois =
      (nome: 'first' | 'all' | 'run' | 'raw') =>
      async (...a: unknown[]) => {
        await passar();
        return (s[nome] as (...x: unknown[]) => unknown)(...a);
      };
    const e = {
      bind: (...a: unknown[]) => embrulhar(s.bind(...a)),
      first: depois('first'),
      all: depois('all'),
      run: depois('run'),
      raw: depois('raw'),
    } as unknown as D1PreparedStatement;
    reais.set(e, s);
    return e;
  };
  const DB = {
    prepare: (q: string) => embrulhar(real.prepare(q)),
    batch: async (l: D1PreparedStatement[]) => {
      await passar();
      return real.batch(l.map((s) => reais.get(s) ?? s));
    },
    exec: async (q: string) => {
      await passar();
      return real.exec(q);
    },
    withSession: () => DB,
  } as unknown as D1Database;
  return { e: { ...env, DB } as Env, idas: () => idas };
}
/**
 * Repete `caso(n)` com a ação no meio em cada ida ao banco: n = 1, 2, … até o pedido ter menos idas que n. `caso` devolve
 * quantas idas houve. Exige pelo menos `minimo` pontos, para o teste não passar sem ter posto nada no meio.
 */
export async function emCadaPonto(caso: (n: number) => Promise<number>, minimo = 2): Promise<void> {
  let n = 1;
  for (; n < 40; n++) if ((await caso(n)) < n) break;
  expect(n - 1, 'pontos do meio testados').toBeGreaterThanOrEqual(minimo);
}
/** Um pedido desta pessoa com o banco dado; depois, ela volta ao normal. */
export async function comEnv<T>(p: Pessoa, e: Env, fn: () => Promise<T>): Promise<T> {
  const antes = p.enviar;
  p.enviar = viaApp(e);
  try {
    return await fn();
  } finally {
    p.enviar = antes;
  }
}
