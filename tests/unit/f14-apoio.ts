import { createExecutionContext, env } from 'cloudflare:test';
import { expect } from 'vitest';
import app from '../../src/worker/index';
import { Aparelho, type Resposta } from './aparelho';
import { consulta, criarSessaoForjada, DIA_MS, ip, retrato } from './helpers';

/** Aparelho com um IP novo a cada pedido, para não esbarrar no limite de tentativas, e atalhos das rotas da F14. */
export class Pessoa extends Aparelho {
  id = '';
  nome = '';

  /** O `X-Conta` (P64) é a conta desta pessoa; sem id conhecido, a última lida em /api/me. */
  override contaEsperada(): string {
    return this.id || this.contaMostrada;
  }

  override pedir(...args: Parameters<Aparelho['pedir']>): Promise<Resposta> {
    this.ip = ip();
    return super.pedir(...args);
  }

  async criarViagem(nome = 'Praia', dataInicio = '2027-01-10', dataFim = '2027-01-20'): Promise<string> {
    const r = await this.pedir('POST', '/api/viagens', { nome, dataInicio, dataFim });
    if (r.status !== 201) throw new Error(`criar viagem: ${r.status} ${r.texto}`);
    return r.json!.id as string;
  }
  async convidar(viagem: string): Promise<Convite> {
    const r = await this.pedirConvite(viagem);
    if (r.status !== 201) throw new Error(`convidar: ${r.status} ${r.texto}`);
    return lerConvite(r);
  }
  pedirConvite = (viagem: string) => this.pedir('POST', `/api/viagens/${viagem}/convites`);
  abrir = (viagem: string) => this.pedir('GET', `/api/viagens/${viagem}`);
  editar = (viagem: string, corpo: unknown) => this.pedir('PATCH', `/api/viagens/${viagem}`, corpo);
  excluir = (viagem: string) => this.pedir('DELETE', `/api/viagens/${viagem}`);
  remover = (viagem: string, userId: string) => this.pedir('DELETE', `/api/viagens/${viagem}/membros/${userId}`);
  sair = (viagem: string) => this.remover(viagem, this.id);
  transferir = (viagem: string, userId: string) => this.pedir('POST', `/api/viagens/${viagem}/transferir`, { userId });
  cancelar = (viagem: string, convite: string) => this.pedir('DELETE', `/api/viagens/${viagem}/convites/${convite}`);
  aceitar = (token: string) => this.pedir('POST', '/api/convites/aceitar', { token });
  olharConvite = (token: string) => this.pedir('POST', '/api/convites/consultar', { token });

  async listar(): Promise<Record<string, unknown>[]> {
    const r = await this.pedir('GET', '/api/viagens');
    if (r.status !== 200) throw new Error(`listar: ${r.status} ${r.texto}`);
    return r.json as unknown as Record<string, unknown>[];
  }
  /** Ids dos convites pendentes que a pessoa vê. */
  async pendentes(viagem: string): Promise<string[]> {
    const r = await this.pedir('GET', `/api/viagens/${viagem}/convites`);
    if (r.status !== 200) throw new Error(`convites: ${r.status} ${r.texto}`);
    return (r.json as unknown as { id: string }[]).map((c) => c.id).sort();
  }
  opcoesPorConvite = (nome: string, token: string) => this.opcoesCom(consulta(nome, token));
}

export interface Convite {
  id: string;
  token: string;
}
export const lerConvite = (r: Resposta): Convite => ({
  id: r.json!.id as string,
  token: new URL(r.json!.link as string).searchParams.get('convite')!,
});

/** Conta com sessão gravada direto no banco: rápida, para os testes que não dependem do passkey. */
export async function conta(nome: string): Promise<Pessoa> {
  const s = await criarSessaoForjada({ nome, expiraEmMs: Date.now() + 60 * DIA_MS, atualizadaEmMs: Date.now() });
  const p = new Pessoa();
  p.id = s.userId;
  p.nome = nome;
  for (const par of s.cookie.split('; ')) {
    const i = par.indexOf('=');
    p.cookies.set(par.slice(0, i), { valor: par.slice(i + 1), caminho: '/' });
  }
  return p;
}

/** Entra com um convite novo de `quem`. */
export async function entrarPor(quem: Pessoa, viagem: string, pessoa: Pessoa): Promise<Pessoa> {
  const r = await pessoa.aceitar((await quem.convidar(viagem)).token);
  if (r.status !== 200) throw new Error(`entrar: ${r.status} ${r.texto}`);
  return pessoa;
}

/** O servidor compara convite e saída em ms: separa os dois instantes. */
export const instante = () => new Promise<void>((ok) => setTimeout(ok, 5));

/** O banco, sem os desafios do passkey, que mudam a cada pedido de opções. */
export async function foto() {
  const { verification: _, ...resto } = await retrato();
  return resto;
}

/** Executa, compara o banco antes e depois, e devolve a resposta. */
export async function semMudar(fn: () => Promise<Resposta>, rotulo = ''): Promise<Resposta> {
  const antes = await foto();
  const r = await fn();
  expect(await foto(), `${rotulo} alterou o banco (resposta ${r.status})`).toEqual(antes);
  return r;
}

export function exigir(r: Resposta, status: number, erro?: string, rotulo = '') {
  expect(r.status, `${rotulo} ${r.texto.slice(0, 200)}`).toBe(status);
  if (erro) expect(r.json, rotulo).toEqual({ erro });
}

export const linhaConvite = (id: string) =>
  env.DB.prepare('SELECT * FROM convite WHERE id = ?').bind(id).first<{
    usado_em: number | null;
    usado_por: string | null;
    viagem_id: string | null;
    criado_por: string | null;
  }>();

export const membrosNoBanco = async (viagem: string) =>
  (
    await env.DB.prepare('SELECT user_id, saiu_em FROM membro WHERE viagem_id = ? ORDER BY user_id')
      .bind(viagem)
      .all<{ user_id: string; saiu_em: number | null }>()
  ).results;
export const ativosNoBanco = async (viagem: string) =>
  (await membrosNoBanco(viagem)).filter((m) => m.saiu_em === null).map((m) => m.user_id);

export async function comGatilho<T>(gatilho: string, fn: () => Promise<T>): Promise<T> {
  await env.DB.prepare(`CREATE TRIGGER teste_f14 ${gatilho}`).run();
  try {
    return await fn();
  } finally {
    await env.DB.prepare('DROP TRIGGER teste_f14').run();
  }
}
export const RECUSAR = "BEGIN SELECT RAISE(ABORT, 'falha simulada (F14)'); END";

/** Completa a viagem até `total` membros ativos, direto no banco. Devolve os ids acrescentados. */
export async function encher(viagem: string, total: number): Promise<string[]> {
  const ids = Array.from({ length: total - (await ativosNoBanco(viagem)).length }, () => crypto.randomUUID());
  const agora = Date.now();
  await env.DB.batch(
    ids.flatMap((id) => [
      env.DB.prepare('INSERT INTO "user" (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').bind(
        id,
        'Figurante',
        agora,
        agora,
      ),
      env.DB.prepare('INSERT INTO membro (viagem_id, user_id, entrou_em) VALUES (?, ?, ?)').bind(viagem, id, agora),
    ]),
  );
  return ids;
}

/** Grava `n` viagens de que a pessoa é a criadora. */
export async function encherViagens(userId: string, n: number): Promise<void> {
  const agora = Date.now();
  await env.DB.batch(
    Array.from({ length: n }, () => crypto.randomUUID()).flatMap((id) => [
      env.DB.prepare(
        "INSERT INTO viagem (id, nome, data_inicio, data_fim, criador_id, criado_em, atualizado_em) VALUES (?, 'Cheia', '2027-01-01', '2027-01-02', ?, ?, ?)",
      ).bind(id, userId, agora, agora),
      env.DB.prepare('INSERT INTO membro (viagem_id, user_id, entrou_em) VALUES (?, ?, ?)').bind(id, userId, agora),
    ]),
  );
}

/** Atende os pedidos com o mesmo Worker e o DONO_ID dado (no SELF ele não está definido). */
export const comDono =
  (donoId: string): Aparelho['enviar'] =>
  async (endereco, init) =>
    app.fetch(new Request(endereco, init), { ...env, DONO_ID: donoId } as never, createExecutionContext());
