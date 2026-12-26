import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { expect } from 'vitest';
import app from '../../src/worker/index';
import type { Resposta } from './aparelho';
import { conta, entrarPor, foto, Pessoa } from './f14-apoio';
import { ORIGEM } from './helpers';

// Apoio dos testes da F03 (reservas e anexos), pela API, tratando o Worker como caixa-preta.
// Por padrão os pedidos vão ao `fetch` do app exportado com um ExecutionContext próprio, e o teste espera o
// `ctx.waitUntil` terminar antes de olhar o KV: assim "nada mudou no KV" é definitivo, não uma questão de tempo.

export type Env = typeof env;

/**
 * Atende com o app exportado e o `env` dado, esperando o trabalho depois da resposta (`waitUntil`). `aoResponder` roda
 * quando a resposta sai, antes dessa espera.
 */
export const viaApp =
  (e: Env = env, aoResponder?: () => void): Pessoa['enviar'] =>
  async (endereco, init) => {
    const ctx = createExecutionContext();
    const res = await app.fetch(new Request(endereco, init), e as never, ctx);
    aoResponder?.();
    // Lê o corpo antes de esperar o contexto: um download em fluxo pode depender do consumo.
    const corpo = await res.arrayBuffer();
    await waitOnExecutionContext(ctx);
    return new Response(res.status === 204 || res.status === 304 ? null : corpo, {
      status: res.status,
      headers: res.headers,
    });
  };

export async function pessoa(nome: string, e: Env = env): Promise<Pessoa> {
  const p = await conta(nome);
  p.enviar = viaApp(e);
  return p;
}

export function semSessao(e: Env = env): Pessoa {
  const p = new Pessoa();
  p.enviar = viaApp(e);
  return p;
}

export const V = (viagem: string) => `/api/viagens/${viagem}`;
export const R = (viagem: string, reserva: string) => `${V(viagem)}/reservas/${reserva}`;
export const A = (viagem: string, reserva: string, anexo: string) => `${R(viagem, reserva)}/anexos/${anexo}`;

export interface RespostaBruta extends Resposta {
  bytes: Uint8Array;
}

/** Pedido com corpo binário (ou fluxo) e resposta em bytes. Repete os cabeçalhos que `Aparelho.pedir` põe. */
export async function bruto(
  p: Pessoa,
  metodo: string,
  caminho: string,
  corpo?: BodyInit | null,
  cabecalhos: Record<string, string | null> = {},
): Promise<RespostaBruta> {
  p.ip = `10.3.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
  const cookie = [...p.cookies].map(([n, c]) => `${n}=${c.valor}`).join('; ');
  const h = new Headers({ Origin: ORIGEM, 'CF-Connecting-IP': p.ip });
  if (cookie) h.set('Cookie', cookie);
  if (p.contaEsperada()) h.set('X-Conta', p.contaEsperada());
  if (corpo instanceof Uint8Array) h.set('Content-Length', String(corpo.byteLength));
  for (const [k, v] of Object.entries(cabecalhos)) {
    if (v === null) h.delete(k);
    else h.set(k, v);
  }
  const init: RequestInit & { duplex?: string } = { method: metodo, headers: h };
  if (corpo !== undefined && corpo !== null) {
    init.body = corpo;
    if (corpo instanceof ReadableStream) init.duplex = 'half';
  }
  const res = await p.enviar(`${ORIGEM}${caminho}`, init);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const texto = new TextDecoder().decode(bytes);
  let json: Resposta['json'] = null;
  try {
    json = JSON.parse(texto) as Resposta['json'];
  } catch {
    // binário ou vazio
  }
  return { status: res.status, texto, json, cookies: [], cabecalhos: res.headers, bytes };
}

export const bytesAleatorios = (n: number) => crypto.getRandomValues(new Uint8Array(n));
export function bytesGrandes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536)));
  return b;
}
export const hash = async (b: Uint8Array) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>))]
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('');

export const enviar = (p: Pessoa, viagem: string, reserva: string, nome: string, b: Uint8Array, h = {}) =>
  bruto(p, 'POST', `${R(viagem, reserva)}/anexos?nome=${encodeURIComponent(nome)}`, b, h);
export const baixar = (p: Pessoa, viagem: string, reserva: string, anexo: string) =>
  bruto(p, 'GET', A(viagem, reserva, anexo));

export const DATA = { local: '2027-01-12T10:00', fuso: 'Europe/London' };
export const reservaValida = (extra: Record<string, unknown> = {}) => ({
  tipo: 'voo',
  titulo: 'Voo de ida',
  inicio: DATA,
  ...extra,
});

/** Link da barra de endereço do Google Maps (F08), com o pino (`!3d…!4d…`) longe do centro da tela (`@`). */
export const linkDoLugar = (nome: string, lat: number, lng: number) =>
  `https://www.google.com/maps/place/${encodeURIComponent(nome).replaceAll('%20', '+')}/@${lat + 0.002},${lng - 0.002},17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d${lat}!4d${lng}!16s%2Fg%2F1?entry=ttu`;
/** Tipos que exigem o link (F08, "Regra por tipo"). */
export const COM_LINK_OBRIGATORIO = ['hospedagem', 'restaurante', 'atracao', 'evento'];

export async function criarReserva(p: Pessoa, viagem: string, extra: Record<string, unknown> = {}): Promise<string> {
  const r = await p.pedir('POST', `${V(viagem)}/reservas`, reservaValida(extra));
  if (r.status !== 201) throw new Error(`criar reserva: ${r.status} ${r.texto}`);
  return r.json!.id as string;
}

export async function anexar(
  p: Pessoa,
  viagem: string,
  reserva: string,
  nome = 'bilhete.pdf',
  b = bytesAleatorios(64),
) {
  const r = await enviar(p, viagem, reserva, nome, b);
  if (r.status !== 201) throw new Error(`anexar: ${r.status} ${r.texto}`);
  return r.json!.id as string;
}

export type Item = Record<string, unknown> & {
  id: string;
  podeEditar: boolean;
  anexos: { id: string; nome: string; tipo: string; tamanho: number }[];
  pessoas: { id: string; nome: string; ativo: boolean }[];
  criadoPor: { id: string; nome: string; ativo: boolean };
};
export async function lista(p: Pessoa, viagem: string): Promise<Item[]> {
  const r = await p.pedir('GET', `${V(viagem)}/reservas`);
  if (r.status !== 200) throw new Error(`listar reservas: ${r.status} ${r.texto}`);
  return r.json as unknown as Item[];
}

/**
 * F17, PR 3: a `versao` da reserva é o `atualizado_em` gravado (Interface, API). Lida no banco para que os testes
 * antigos de PATCH, cujo assunto não é a edição simultânea, mandem a versão certa mesmo sem poder ler a reserva
 * (estranho, ex-membro). Reserva inexistente → 1 (qualquer número serve: o assunto desses testes é o 404).
 * A igualdade com o `versao` do GET é conferida em f17-edicao.test.ts.
 */
export async function versaoGravada(reserva: string): Promise<number> {
  const l = await env.DB.prepare('SELECT atualizado_em FROM reserva WHERE id = ?')
    .bind(reserva)
    .first<{ atualizado_em: number }>();
  return l?.atualizado_em ?? 1;
}

/** PATCH da reserva com a versão gravada agora (sem disputa). O corpo pode já trazer `versao`, que prevalece. */
export async function editarReserva(p: Pessoa, viagem: string, reserva: string, corpo: Record<string, unknown>) {
  return p.pedir('PATCH', R(viagem, reserva), { versao: await versaoGravada(reserva), ...corpo });
}

// ---------- KV e D1 lidos diretamente ----------

export async function chavesKV(): Promise<string[]> {
  const nomes: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await env.ANEXOS.list(cursor ? { cursor } : {});
    nomes.push(...r.keys.map((k) => k.name));
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  return nomes.sort();
}

export async function chavesD1(where = '1 = 1', ...binds: unknown[]): Promise<string[]> {
  return (
    await env.DB.prepare(`SELECT chave FROM anexo WHERE ${where} ORDER BY chave`)
      .bind(...binds)
      .all<{ chave: string }>()
  ).results.map((r) => r.chave);
}

/** Banco inteiro (F14 + tabelas da F03) e todas as chaves do KV. */
export async function estado() {
  const f = await foto();
  const t = async (sql: string) => (await env.DB.prepare(sql).all()).results;
  return {
    ...f,
    reserva: await t('SELECT * FROM reserva ORDER BY id'),
    reserva_pessoa: await t('SELECT * FROM reserva_pessoa ORDER BY reserva_id, user_id'),
    anexo: await t('SELECT * FROM anexo ORDER BY id'),
    kv: await chavesKV(),
  };
}

/** Executa, compara D1 e KV antes e depois, e devolve a resposta. */
export async function nadaMuda<T extends { status: number }>(fn: () => Promise<T>, rotulo = ''): Promise<T> {
  const antes = await estado();
  const r = await fn();
  expect(await estado(), `${rotulo} alterou o D1 ou o KV (resposta ${r.status})`).toEqual(antes);
  return r;
}

export function exigir(
  r: { status: number; texto: string; json: unknown },
  status: number,
  erro?: string,
  rotulo = '',
) {
  expect(r.status, `${rotulo} ${r.texto.slice(0, 200)}`).toBe(status);
  if (erro) expect(r.json, rotulo).toEqual({ erro });
}

/** Toda chave do KV criada depois de `antes` está na tabela anexo, e vice-versa (nenhum órfão novo). */
export async function semOrfaoNovo(antes: string[]) {
  const novas = (await chavesKV()).filter((k) => !antes.includes(k));
  const d1 = await chavesD1();
  expect(
    novas.filter((k) => !d1.includes(k)),
    'chaves novas no KV sem linha no D1',
  ).toEqual([]);
}

// ---------- KV com falha (costura da seção Testes) ----------

export type OperacaoKV = 'put' | 'get' | 'delete';
export function kvCom(
  falhas: Partial<Record<OperacaoKV, 'erro' | 'cota' | 'nulo' | (() => Promise<unknown>)>>,
  /** Roda antes de cada `put` real (para pôr outra ação exatamente no meio do envio). */
  antesDeGravar?: () => Promise<void>,
): KVNamespace {
  const real = env.ANEXOS;
  const falhar = (op: OperacaoKV) => {
    const f = falhas[op]!;
    if (typeof f === 'function') return f();
    if (f === 'nulo') return Promise.resolve(op === 'get' ? null : undefined);
    const msg = f === 'cota' ? `KV ${op}() limit exceeded for the day.` : `KV ${op}() falhou (simulado)`;
    return Promise.reject(new Error(msg));
  };
  const kv = {
    get: (...a: unknown[]) => (falhas.get ? falhar('get') : (real.get as (...x: unknown[]) => unknown)(...a)),
    getWithMetadata: (...a: unknown[]) =>
      falhas.get
        ? Promise.resolve(falhar('get')).then((v) => ({ value: v ?? null, metadata: null }))
        : (real.getWithMetadata as (...x: unknown[]) => unknown)(...a),
    put: (...a: unknown[]) => {
      if (falhas.put) {
        // Consome o fluxo, como o KV faria antes de recusar.
        const v = a[1];
        if (v instanceof ReadableStream) void v.cancel().catch(() => {});
        return falhar('put');
      }
      if (antesDeGravar) return antesDeGravar().then(() => (real.put as (...x: unknown[]) => unknown)(...a));
      return (real.put as (...x: unknown[]) => unknown)(...a);
    },
    delete: (...a: unknown[]) =>
      falhas.delete ? falhar('delete') : (real.delete as (...x: unknown[]) => unknown)(...a),
    list: (...a: unknown[]) => (real.list as (...x: unknown[]) => unknown)(...a),
  };
  return kv as unknown as KVNamespace;
}
/**
 * O pior caso de um envio interrompido: o KV recusa o `put`, mas fica com um pedaço do arquivo. O app tem de apagá-lo.
 *
 * O Miniflare faz isso sozinho, só que em segundo plano: a linha da chave entra depois de o `put` já ter sido recusado
 * e, se a máquina demora, depois do `delete` do app, e a chave volta. Isso é do simulador, e nenhum código do app o
 * evitaria. Aqui o fluxo vai para KV_RECUSADOS, que ninguém lista, só para a recusa ser a verdadeira; o pedaço é gravado
 * em ANEXOS antes de o app saber dela. Assim, chave que sobra é sempre do app.
 */
export function kvQueGuardaPedaco() {
  const passos: { passo: 'gravou' | 'apagou' | 'respondeu'; chave?: string }[] = [];
  const kv = {
    ...kvCom({}),
    put: async (chave: string, fluxo: ReadableStream) => {
      try {
        await env.KV_RECUSADOS.put(chave, fluxo);
      } finally {
        await env.ANEXOS.put(chave, 'pedaço do arquivo');
        passos.push({ passo: 'gravou', chave });
      }
    },
    delete: async (chave: string) => {
      // Demora de propósito: se o app não esperasse o `delete`, a resposta sairia antes dele.
      await new Promise((ok) => setTimeout(ok, 50));
      await env.ANEXOS.delete(chave);
      passos.push({ passo: 'apagou', chave });
    },
  } as unknown as KVNamespace;
  return { kv, passos };
}
export const envCom = (kv: KVNamespace, extra: Record<string, unknown> = {}): Env =>
  ({ ...env, ANEXOS: kv, ...extra }) as Env;

// ---------- Cenário da matriz ----------

export interface Cenario {
  viagem: string;
  criador: Pessoa;
  autor: Pessoa;
  outro: Pessoa;
  ex: Pessoa;
  estranho: Pessoa;
  sem: Pessoa;
}

/** Viagem com criador, autor (membro), outro membro, ex-membro, estranho e alguém sem sessão. */
export async function cenario(
  e: Env = env,
  // I09: a reserva só começa num dia da viagem; o teste com outras datas pede uma viagem que as cubra.
  datas: { inicio: string; fim: string } = { inicio: '2027-01-10', fim: '2027-01-20' },
): Promise<Cenario> {
  const criador = await pessoa('Criador', e);
  // P96: a viagem padrão cobre as datas das reservas do C6 e do B1 (14 e 15/01), para o B2 não decidir esses testes.
  const viagem = await criador.criarViagem('Lisboa', datas.inicio, datas.fim);
  const autor = await entrarPor(criador, viagem, await pessoa('Autor', e));
  const outro = await entrarPor(criador, viagem, await pessoa('Outro', e));
  const ex = await entrarPor(criador, viagem, await pessoa('Ex', e));
  const estranho = await pessoa('Estranho', e);
  return { viagem, criador, autor, outro, ex, estranho, sem: semSessao(e) };
}
export async function tirar(c: Cenario) {
  const r = await c.ex.sair(c.viagem);
  if (r.status !== 204) throw new Error(`sair: ${r.status} ${r.texto}`);
}

/** Linha de anexo direto no banco (para encher os limites sem gastar tempo nem o KV). */
export function linhaAnexo(viagem: string, reserva: string, userId: string, tamanho = 1, chave = crypto.randomUUID()) {
  return env.DB.prepare(
    'INSERT INTO anexo (id, reserva_id, viagem_id, chave, nome, tipo, tamanho, enviado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(crypto.randomUUID(), reserva, viagem, chave, 'cheio.pdf', 'pdf', tamanho, userId, Date.now());
}
export function linhaReserva(viagem: string, userId: string, id = crypto.randomUUID()) {
  const agora = Date.now();
  return env.DB.prepare(
    `INSERT INTO reserva (id, viagem_id, criado_por, tipo, titulo, inicio_local, inicio_fuso, inicio_utc, criado_em, atualizado_em)
     VALUES (?, ?, ?, 'outro', 'Cheia', '2027-01-12', 'Europe/London', ?, ?, ?)`,
  ).bind(id, viagem, userId, Date.UTC(2027, 0, 12), agora, agora);
}

export async function emLotes(stmts: D1PreparedStatement[]) {
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
}

export const MIB = 1024 * 1024;
export const ehUuidNaoVazado = (texto: string, chaves: string[]) => chaves.every((k) => !texto.includes(k));
