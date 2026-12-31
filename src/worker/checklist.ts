// Checklist da viagem (F19). Como nos lugares, a permissão é conferida no mesmo SQL que lê ou grava: a primeira consulta do
// batch só explica a recusa; quem decide é a condição de cada comando. O item `eu` de outra pessoa é, em tudo, como um id que
// não existe, também para o criador da viagem.
// Parâmetros fixos em todos os comandos: ?1 viagem, ?2 quem pede, ?3 item.
import { ITENS_DO_GRUPO_MAX, ITENS_SO_EU_MAX, type Alcance } from '../shared/checklist';
import { AGORA } from './convite';
import { ATIVO, comando } from './reservas';
import { ACESSO, EU, mudou, primeira } from './viagens';

export type RecusaChecklist =
  | 'nao_encontrado'
  | 'sem_permissao'
  | 'item_ja_salvo'
  | 'limite_de_itens'
  | 'marca_mudou'
  /** Desmarcar um item do grupo sem dizer de quem é a marca. */
  | 'corpo_invalido';

/** O texto do banco não é o que a pessoa viu: o de agora vai na resposta, e nada foi gravado. */
export interface ItemMudou {
  textoAtual: string;
}

/** O item `i` aparece para ?2. */
const VEJO = `(i.alcance <> 'eu' OR i.criado_por = ?2)`;
/** Acesso de ?2 à viagem ?1, com o item ?3 dela em `i` (nulo se não existe para ?2). Sem linha: 404. */
const COM_ITEM = `${EU} LEFT JOIN checklist_item i ON i.id = ?3 AND i.viagem_id = v.id AND ${VEJO} WHERE v.id = ?1`;
/** O item ?3 existe para ?2. */
const EXISTE = `EXISTS (SELECT 1 FROM ${COM_ITEM} AND i.id IS NOT NULL)`;
/** ?2 edita e exclui o item `i`, na viagem `v`. */
const PODE = `(i.criado_por = ?2 OR (i.alcance <> 'eu' AND v.criador_id = ?2))`;

interface LinhaItem {
  id: string;
  texto: string;
  alcance: Alcance;
  autorId: string;
  marcas: string | null;
  feitoId: string | null;
  feitoNome: string | null;
  feitoAtivo: number;
}

/** Os itens que a pessoa vê, na ordem em que entraram; null se ela não é membro ativo. */
export async function listarChecklist(db: D1Database, viagemId: string, userId: string) {
  const valores = [viagemId, userId];
  const [acesso, itens] = await db.batch([
    comando(db, `SELECT v.criador_id = ?2 AS criador FROM ${ACESSO}`, valores),
    // As marcas vêm num texto só por item: uma linha por marca chegaria a 2 mil linhas para o Worker montar.
    comando(
      db,
      `SELECT i.id, i.texto, i.alcance, i.criado_por AS autorId,
         CASE WHEN i.alcance <> 'grupo' THEN (SELECT group_concat(k.user_id) FROM (
           SELECT c.user_id FROM checklist_marca c
           JOIN membro x ON x.viagem_id = ?1 AND x.user_id = c.user_id AND x.saiu_em IS NULL
           WHERE c.item_id = i.id ORDER BY c.em, c.user_id) k) END AS marcas,
         f.user_id AS feitoId, u.name AS feitoNome, ${ATIVO('f.user_id')} AS feitoAtivo
       FROM checklist_item i
       LEFT JOIN checklist_marca f ON i.alcance = 'grupo' AND f.item_id = i.id
       LEFT JOIN "user" u ON u.id = f.user_id
       WHERE i.viagem_id = ?1 AND ${VEJO} AND EXISTS (SELECT 1 FROM ${ACESSO})
       ORDER BY i.criado_em, i.id`,
      valores,
    ),
  ]);
  const eu = primeira<{ criador: number }>(acesso);
  if (!eu) return null;
  return (itens?.results as unknown as LinhaItem[]).map((i) => ({
    id: i.id,
    texto: i.texto,
    alcance: i.alcance,
    marcas: i.marcas?.split(',') ?? [],
    feitoPor: i.feitoId === null ? null : { id: i.feitoId, nome: i.feitoNome, ativo: !!i.feitoAtivo },
    podeEditar: !!eu.criador || i.autorId === userId,
  }));
}

/** `criado` false: o mesmo pedido já tinha valido. `texto` já vem conferido. */
export async function criarItem(
  db: D1Database,
  viagemId: string,
  userId: string,
  { id, texto, alcance }: { id: string; texto: string; alcance: Alcance },
): Promise<{ criado: boolean } | RecusaChecklist> {
  const valores = [viagemId, userId, id, alcance, texto];
  // Cada teto só conta o que ele limita: o dos itens `eu` não denuncia os de outra pessoa.
  const CABE =
    alcance === 'eu'
      ? `(SELECT count(*) FROM checklist_item WHERE viagem_id = ?1 AND alcance = 'eu' AND criado_por = ?2) < ${ITENS_SO_EU_MAX}`
      : `(SELECT count(*) FROM checklist_item WHERE viagem_id = ?1 AND alcance <> 'eu') < ${ITENS_DO_GRUPO_MAX}`;
  const [leitura, criado] = await db.batch([
    comando(
      db,
      `SELECT EXISTS (SELECT 1 FROM checklist_item WHERE id = ?3) AS usado,
         EXISTS (SELECT 1 FROM checklist_item WHERE id = ?3 AND viagem_id = ?1 AND criado_por = ?2 AND alcance = ?4
           AND texto = ?5) AS igual FROM ${ACESSO}`,
      valores,
    ),
    comando(
      db,
      `INSERT INTO checklist_item (id, viagem_id, criado_por, alcance, texto, criado_em, atualizado_em)
       SELECT ?3, ?1, ?2, ?4, ?5, ${AGORA}, ${AGORA} WHERE EXISTS (SELECT 1 FROM ${ACESSO}) AND ${CABE}
       ON CONFLICT (id) DO NOTHING`,
      valores,
    ),
  ]);
  const d = primeira<{ usado: number; igual: number }>(leitura);
  if (!d) return 'nao_encontrado';
  if (mudou(criado)) return { criado: true };
  if (d.igual) return { criado: false };
  return d.usado ? 'item_ja_salvo' : 'limite_de_itens';
}

/** Marca o item como feito por ?2. Já marcado, nada muda; em `grupo`, vale o primeiro. */
export async function marcarItem(
  db: D1Database,
  viagemId: string,
  userId: string,
  itemId: string,
): Promise<RecusaChecklist | null> {
  const valores = [viagemId, userId, itemId];
  const [leitura] = await db.batch([
    comando(db, `SELECT i.id IS NOT NULL AS existe FROM ${COM_ITEM}`, valores),
    comando(
      db,
      `INSERT INTO checklist_marca (item_id, user_id, em)
       SELECT ?3, ?2, ${AGORA} WHERE ${EXISTE}
         AND NOT EXISTS (SELECT 1 FROM checklist_marca o JOIN checklist_item g ON g.id = o.item_id
           WHERE o.item_id = ?3 AND g.alcance = 'grupo')
       ON CONFLICT (item_id, user_id) DO NOTHING`,
      valores,
    ),
  ]);
  return primeira<{ existe: number }>(leitura)?.existe ? null : 'nao_encontrado';
}

/**
 * Tira a própria marca ou, em `grupo`, a de `de`, que é quem a pessoa viu como autor: a marca que outro pôs depois não sai.
 * Já desmarcado, nada muda.
 */
export async function desmarcarItem(
  db: D1Database,
  viagemId: string,
  userId: string,
  itemId: string,
  de: string | undefined,
): Promise<RecusaChecklist | null> {
  const valores = [viagemId, userId, itemId, de];
  const [leitura] = await db.batch([
    comando(
      db,
      `SELECT i.alcance, (SELECT m.user_id FROM checklist_marca m WHERE m.item_id = i.id AND i.alcance = 'grupo') AS feito
       FROM ${COM_ITEM}`,
      valores,
    ),
    comando(
      db,
      `DELETE FROM checklist_marca WHERE item_id = ?3 AND ${EXISTE}
         AND user_id = CASE (SELECT alcance FROM checklist_item WHERE id = ?3) WHEN 'grupo' THEN ?4 ELSE ?2 END`,
      valores,
    ),
  ]);
  const d = primeira<{ alcance: Alcance | null; feito: string | null }>(leitura);
  if (!d?.alcance) return 'nao_encontrado';
  if (d.alcance !== 'grupo') return null;
  if (de === undefined) return 'corpo_invalido';
  return d.feito !== null && d.feito !== de ? 'marca_mudou' : null;
}

/** Grava o texto, se o do banco ainda é `antes`, o que a pessoa viu, ou já é o novo: repetir o pedido dá o mesmo resultado. */
export async function editarItem(
  db: D1Database,
  viagemId: string,
  userId: string,
  itemId: string,
  { texto, antes }: { texto: string; antes: string },
): Promise<RecusaChecklist | ItemMudou | null> {
  const valores = [viagemId, userId, itemId, texto, antes];
  const [leitura, gravou] = await db.batch([
    comando(db, `SELECT i.texto, ${PODE} AS pode FROM ${COM_ITEM}`, valores),
    comando(
      db,
      `UPDATE checklist_item AS i SET texto = ?4, atualizado_em = ${AGORA}
       WHERE i.id = ?3 AND i.viagem_id = ?1 AND i.texto IN (?4, ?5) AND EXISTS (SELECT 1 FROM ${ACESSO} AND ${PODE})`,
      valores,
    ),
  ]);
  const d = primeira<{ texto: string | null; pode: number }>(leitura);
  if (!d || d.texto === null) return 'nao_encontrado';
  if (mudou(gravou)) return null;
  return d.pode ? { textoAtual: d.texto } : 'sem_permissao';
}

export async function excluirItem(
  db: D1Database,
  viagemId: string,
  userId: string,
  itemId: string,
): Promise<RecusaChecklist | null> {
  const valores = [viagemId, userId, itemId];
  const [leitura, apagou] = await db.batch([
    comando(db, `SELECT i.id IS NOT NULL AS existe FROM ${COM_ITEM}`, valores),
    // As marcas saem junto (FK em cascata).
    comando(
      db,
      `DELETE FROM checklist_item AS i
       WHERE i.id = ?3 AND i.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO} AND ${PODE})`,
      valores,
    ),
  ]);
  if (!primeira<{ existe: number }>(leitura)?.existe) return 'nao_encontrado';
  return mudou(apagou) ? null : 'sem_permissao';
}
