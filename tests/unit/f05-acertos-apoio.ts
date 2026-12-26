import { env } from 'cloudflare:test';
import { expect } from 'vitest';
import { saldosPorPar } from '../../src/shared/gasto';
import { exigir, pessoa, V } from './f03-apoio';
import type { Pessoa } from './f14-apoio';
import { type Acerto, ler, type Moeda } from './f05-apoio';

// Apoio dos testes de API da F05, PR 2 (acertos), pela seção Interface da spec. Tudo inventado.

export const AC = (viagem: string, acerto?: string) =>
  `${V(viagem)}/acertos${acerto === undefined ? '' : `/${acerto}`}`;

/** Corpo do POST: `de` deve £10,00 a `para` e paga tudo, com o que faltar no padrão. */
export const corpoAcerto = (de: { id: string }, para: { id: string }, extra: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID() as string,
  de: de.id,
  para: para.id,
  valor: 1000 as number,
  dividaVista: 1000 as number,
  moedaVista: 'GBP' as Moeda,
  ...extra,
});
export const marcar = (p: Pessoa, viagem: string, c: unknown) => p.pedir('POST', AC(viagem), c);
/** Marca e exige 201. Sem `dividaVista`, a dívida é o próprio valor. */
export async function acertar(p: Pessoa, viagem: string, de: Pessoa, para: Pessoa, valor = 1000, dividaVista = valor) {
  const r = await marcar(p, viagem, corpoAcerto(de, para, { valor, dividaVista }));
  exigir(r, 201);
  return r.json!.acerto as Acerto;
}
export const desfazer = (p: Pessoa, viagem: string, acerto: string) => p.pedir('DELETE', AC(viagem, acerto));
export const contas = (p: Pessoa, viagem: string, quem: string) =>
  p.pedir('GET', `${V(viagem)}/membros/${quem}/contas`);

export const acertosNoBanco = async (viagem: string) =>
  (
    await env.DB.prepare('SELECT * FROM acerto WHERE viagem_id = ? ORDER BY id')
      .bind(viagem)
      .all<Record<string, unknown>>()
  ).results;
/** O que a tela da pessoa mostra: por par, positivo se o outro lhe deve. */
export async function saldos(p: Pessoa, viagem: string): Promise<Record<string, number>> {
  const { gastos, acertos } = await ler(p, viagem);
  return saldosPorPar(p.id, gastos, acertos);
}
/** Quanto `de` deve a `para`, conferido pelos dois lados do par quando os dois ainda leem a viagem. */
export async function divida(viagem: string, de: Pessoa, para: Pessoa): Promise<number> {
  const [a, b] = [(await saldos(para, viagem))[de.id] ?? 0, (await saldos(de, viagem))[para.id] ?? 0];
  expect(a, 'os dois lados do par').toBe(0 - b);
  return a;
}

/** Outro aparelho da mesma pessoa, com a mesma sessão: os pedidos dele não passam pelo `env` trocado do primeiro. */
export async function outroAparelho(p: Pessoa): Promise<Pessoa> {
  const o = await pessoa('Aparelho');
  o.id = p.id;
  o.cookies.clear();
  for (const [k, v] of p.cookies) o.cookies.set(k, v);
  return o;
}

/** Repete a linha de um acerto no banco, com ids novos, `n` vezes. */
export async function repetirAcerto(viagem: string, id: string, n: number) {
  const linha = (await acertosNoBanco(viagem)).find((a) => a.id === id)!;
  const cols = Object.keys(linha);
  const sql = `INSERT INTO acerto (${cols.join()}) VALUES (${cols.map(() => '?').join()})`;
  for (let i = 0; i < n; i += 50)
    await env.DB.batch(
      Array.from({ length: Math.min(50, n - i) }, () =>
        env.DB.prepare(sql).bind(...cols.map((c) => (c === 'id' ? crypto.randomUUID() : linha[c]))),
      ),
    );
}
