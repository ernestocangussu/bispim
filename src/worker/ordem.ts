// Ordem dos itens de cada dia do Roteiro (F12). Como nos lugares, a permissão é conferida no mesmo SQL que lê ou grava: a
// primeira consulta do batch só explica a recusa; quem decide é a condição do comando.
import { AGORA } from './convite';
import { comando } from './reservas';
import { ACESSO, mudou, primeira } from './viagens';

export type RecusaOrdem = 'nao_encontrado' | 'sem_permissao' | 'ordem_mudou';

export interface OrdemDoDia {
  /** Ids de reservas e lugares. */
  itens: string[];
  rev: number;
}

const SOU_CRIADOR = `EXISTS (SELECT 1 FROM ${ACESSO} AND v.criador_id = ?2)`;
const PAPEL = `SELECT v.criador_id = ?2 AS criador FROM ${ACESSO}`;

/** Os dias que têm ordem gravada; null se a pessoa não é membro ativo. */
export async function lerOrdem(
  db: D1Database,
  viagemId: string,
  userId: string,
): Promise<Record<string, OrdemDoDia> | null> {
  const valores = [viagemId, userId];
  const [acesso, dias] = await db.batch([
    comando(db, PAPEL, valores),
    comando(
      db,
      `SELECT dia, itens, rev FROM ordem_dia
       WHERE viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO}) ORDER BY dia`,
      valores,
    ),
  ]);
  if (!primeira(acesso)) return null;
  const linhas = (dias?.results ?? []) as unknown as { dia: string; itens: string; rev: number }[];
  return Object.fromEntries(linhas.map((l) => [l.dia, { itens: JSON.parse(l.itens) as string[], rev: l.rev }]));
}

/**
 * Grava a lista inteira do dia, se `rev` é a atual (0: o dia não tem lista), e devolve a nova. Lista igual à gravada: nada
 * muda, e volta a `rev` atual, seja qual for a do pedido; assim, repetir um pedido sem resposta dá o mesmo resultado.
 */
export async function gravarOrdem(
  db: D1Database,
  viagemId: string,
  userId: string,
  dia: string,
  { itens, rev }: OrdemDoDia,
): Promise<{ rev: number } | RecusaOrdem> {
  const valores = [viagemId, userId, dia, JSON.stringify(itens), rev];
  const [acesso, gravou, leitura] = await db.batch([
    comando(db, PAPEL, valores),
    comando(
      db,
      `INSERT INTO ordem_dia (viagem_id, dia, itens, rev, atualizado_em)
       SELECT ?1, ?3, ?4, 1, ${AGORA} WHERE ${SOU_CRIADOR}
         AND (?5 = 0 OR EXISTS (SELECT 1 FROM ordem_dia WHERE viagem_id = ?1 AND dia = ?3))
       ON CONFLICT (viagem_id, dia) DO UPDATE
         SET itens = excluded.itens, rev = rev + 1, atualizado_em = excluded.atualizado_em
         WHERE rev = ?5 AND itens <> excluded.itens`,
      valores,
    ),
    comando(db, `SELECT rev, itens = ?4 AS igual FROM ordem_dia WHERE viagem_id = ?1 AND dia = ?3`, valores),
  ]);
  const eu = primeira<{ criador: number }>(acesso);
  if (!eu) return 'nao_encontrado';
  if (!eu.criador) return 'sem_permissao';
  const atual = primeira<{ rev: number; igual: number }>(leitura);
  return atual && (mudou(gravou) || atual.igual) ? { rev: atual.rev } : 'ordem_mudou';
}
