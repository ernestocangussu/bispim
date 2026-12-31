import { env } from 'cloudflare:test';
import { expect } from 'vitest';
import type { Resposta } from './aparelho';
import { exigir, pessoa, V } from './f03-apoio';
import { entrarPor, foto, type Pessoa } from './f14-apoio';

// Apoio dos testes de API da F19 (checklist), pela seção Interface da spec, com o Worker como caixa-preta. Tudo inventado.

export type Alcance = 'cada' | 'grupo' | 'eu';
export interface Item {
  id: string;
  texto: string;
  alcance: Alcance;
  marcas: string[];
  feitoPor: { id: string; nome: string; ativo: boolean } | null;
  podeEditar: boolean;
}
export const LIMITE = 100;

export const C = (viagem: string, item?: string) => `${V(viagem)}/checklist${item === undefined ? '' : `/${item}`}`;
export const novo = (alcance: Alcance, texto = 'Passaporte', id: string = crypto.randomUUID()) => ({
  id,
  texto,
  alcance,
});
export const postar = (p: Pessoa, viagem: string, corpo: unknown) => p.pedir('POST', C(viagem), corpo);
/** Adiciona, exige 201 e devolve o id. */
export async function adicionar(p: Pessoa, viagem: string, alcance: Alcance, texto?: string): Promise<string> {
  const corpo = novo(alcance, texto);
  const r = await postar(p, viagem, corpo);
  exigir(r, 201);
  expect(r.json).toEqual({ id: corpo.id });
  return corpo.id;
}
export const pedirLista = (p: Pessoa, viagem: string) => p.pedir('GET', C(viagem));
export async function ler(p: Pessoa, viagem: string): Promise<Item[]> {
  const r = await pedirLista(p, viagem);
  exigir(r, 200);
  return r.json as unknown as Item[];
}
/** O item como a pessoa o lê agora. */
export const um = async (p: Pessoa, viagem: string, id: string) => (await ler(p, viagem)).find((i) => i.id === id)!;
export const pedirMarca = (p: Pessoa, viagem: string, id: string, corpo: unknown) =>
  p.pedir('PUT', `${C(viagem, id)}/marca`, corpo);
export async function marcar(p: Pessoa, viagem: string, id: string): Promise<void> {
  const r = await pedirMarca(p, viagem, id, { marcada: true });
  exigir(r, 200);
  expect(r.json).toEqual({ ok: true });
}
/** Desmarca; em `grupo`, `de` é quem a pessoa viu como autor. */
export const desmarcar = (p: Pessoa, viagem: string, id: string, de?: string) =>
  pedirMarca(p, viagem, id, de === undefined ? { marcada: false } : { marcada: false, de });
export const mudar = (p: Pessoa, viagem: string, id: string, texto: unknown, antes: unknown) =>
  p.pedir('PATCH', C(viagem, id), { texto, antes });
export const apagar = (p: Pessoa, viagem: string, id: string) => p.pedir('DELETE', C(viagem, id));

/** Tudo o que distingue uma resposta de outra, menos o que muda a cada pedido. */
export const inteira = (r: Resposta) => ({
  status: r.status,
  texto: r.texto,
  cabecalhos: [...r.cabecalhos].filter(([k]) => !/^(date|x-request-id|cf-ray|server-timing)$/.test(k)).sort(),
});

const tudo = async (sql: string) => (await env.DB.prepare(sql).all<Record<string, unknown>>()).results;
export const estado = async () => ({
  ...(await foto()),
  item: await tudo('SELECT * FROM checklist_item ORDER BY id'),
  marca: await tudo('SELECT * FROM checklist_marca ORDER BY item_id, user_id'),
});
/** Executa e exige que nada tenha mudado no banco. */
export async function nadaMuda(fn: () => Promise<Resposta>, rotulo = ''): Promise<Resposta> {
  const antes = await estado();
  const r = await fn();
  expect(await estado(), `${rotulo} alterou o banco (resposta ${r.status})`).toEqual(antes);
  return r;
}
export const marcasNoBanco = async (item: string) =>
  (
    await env.DB.prepare('SELECT user_id FROM checklist_marca WHERE item_id = ? ORDER BY user_id')
      .bind(item)
      .all<{ user_id: string }>()
  ).results.map((l) => l.user_id);

/** Completa a lista com `n` itens, direto no banco. */
export async function encherItens(viagem: string, autor: string, alcance: Alcance, n: number): Promise<string[]> {
  const ids = Array.from({ length: n }, () => crypto.randomUUID() as string);
  const agora = Date.now();
  for (let i = 0; i < n; i += 50)
    await env.DB.batch(
      ids
        .slice(i, i + 50)
        .map((id, j) =>
          env.DB.prepare(
            'INSERT INTO checklist_item (id, viagem_id, criado_por, alcance, texto, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?)',
          ).bind(id, viagem, autor, alcance, `Item ${i + j}`, agora + i + j, agora + i + j),
        ),
    );
  return ids;
}

export interface Cena {
  viagem: string;
  /** Criadora da viagem. */
  ana: Pessoa;
  beto: Pessoa;
  caio: Pessoa;
}
export async function cena(datas: [string, string] = ['2027-01-10', '2027-01-20']): Promise<Cena> {
  const ana = await pessoa('Ana');
  const viagem = await ana.criarViagem('Praia', ...datas);
  return {
    viagem,
    ana,
    beto: await entrarPor(ana, viagem, await pessoa('Beto')),
    caio: await entrarPor(ana, viagem, await pessoa('Caio')),
  };
}
export async function sair(viagem: string, p: Pessoa) {
  exigir(await p.sair(viagem), 204);
}
