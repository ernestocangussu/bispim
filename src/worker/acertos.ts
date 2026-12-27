// Pagamentos entre duas pessoas do grupo (F05, PR 2). Só quem enviou e quem recebeu veem um. A dívida que a tela mostrou, o
// limite e a gravação são um comando só: quem decide é a condição dele, e as leituras do batch só explicam a recusa.
import { ACERTOS_POR_VIAGEM_MAX, type Acerto, type Moeda } from '../shared/gasto';
import { AGORA } from './convite';
import { ATIVO, comando } from './reservas';
import { dividaDe, MOEDA_DO_GRUPO, temParAberto } from './saldos';
import { ACESSO, mudou, primeira } from './viagens';

/** A pessoa ?2, membro ativo da viagem ?1, enviou ou recebeu o acerto `a`. */
export const VEJO_ACERTO = `a.viagem_id = ?1 AND ?2 IN (a.de, a.para) AND EXISTS (SELECT 1 FROM ${ACESSO})`;

export interface LinhaDeAcerto extends Omit<Acerto, 'cancelado'> {
  canceladoPor: string | null;
  canceladoEm: number | null;
}

export const LINHA_DE_ACERTO = `SELECT a.id, a.de, a.para, a.moeda, a.valor, a.dia, a.criado_por AS criadoPor,
    a.criado_em AS criadoEm, a.cancelado_por AS canceladoPor, a.cancelado_em AS canceladoEm
  FROM acerto a WHERE ${VEJO_ACERTO}`;

export const acertoDa = ({ canceladoPor, canceladoEm, ...resto }: LinhaDeAcerto): Acerto => ({
  ...resto,
  cancelado: canceladoPor !== null && canceladoEm !== null ? { por: canceladoPor, em: canceladoEm } : null,
});

/** O pedido já conferido por rotas-gastos.ts. */
export interface NovoAcerto extends Pick<Acerto, 'id' | 'de' | 'para' | 'valor'> {
  /** Quanto `de` devia a `para` na tela de quem pede. */
  dividaVista: number;
  /** Em que moeda a tela mostrou a dívida. */
  moedaVista: Moeda;
}

export type RecusaAcerto =
  | { erro: 'nao_encontrado' | 'limite_de_acertos' }
  /** Quanto `de` deve a `para` agora; zero ou negativo se já não deve. `moeda` null: o grupo não tem mais uma. */
  | { erro: 'saldo_mudou'; divida: number; moeda: Moeda | null }
  /** `acerto` só vai se a pessoa pode vê-lo. */
  | { erro: 'acerto_ja_salvo'; acerto?: Acerto };

/** Grava o pagamento, na moeda do grupo. Repetir o mesmo pedido devolve o que já está gravado, sem reconferir a dívida nem a moeda. */
export async function marcarAcerto(
  db: D1Database,
  viagemId: string,
  userId: string,
  novo: NovoAcerto,
): Promise<{ acerto: Acerto; criado: boolean } | RecusaAcerto> {
  const valores = [viagemId, userId, novo.id, novo.de, novo.para, novo.valor, novo.dividaVista, novo.moedaVista];
  // A outra pessoa pode já ter saído da viagem.
  const doPar = `(?2 IN (?4, ?5) AND (SELECT count(*) FROM membro WHERE viagem_id = ?1 AND user_id IN (?4, ?5)) = 2)`;
  const divida = dividaDe('?4', '?5');
  const [gravou, leitura, gravado] = await db.batch([
    // O mesmo número em outra moeda é outra dívida: a moeda também precisa ser a que a tela mostrou.
    comando(
      db,
      `INSERT INTO acerto (id, viagem_id, de, para, moeda, valor, dia, criado_por, criado_em)
       SELECT ?3, ?1, ?4, ?5, ?8, ?6, date('now'), ?2, ${AGORA}
       WHERE EXISTS (SELECT 1 FROM ${ACESSO}) AND ${doPar} AND ${divida} = ?7 AND ${MOEDA_DO_GRUPO} = ?8
         AND (SELECT count(*) FROM acerto WHERE viagem_id = ?1) < ${ACERTOS_POR_VIAGEM_MAX}
       ON CONFLICT (id) DO NOTHING`,
      valores,
    ),
    comando(
      db,
      `SELECT ${doPar} AS doPar, EXISTS (SELECT 1 FROM acerto WHERE id = ?3) AS existe, ${divida} AS divida,
         ${MOEDA_DO_GRUPO} AS moeda FROM ${ACESSO}`,
      valores.slice(0, 5),
    ),
    comando(db, `${LINHA_DE_ACERTO} AND a.id = ?3`, valores.slice(0, 3)),
  ]);
  const estado = primeira<{ doPar: number; existe: number; divida: number; moeda: Moeda | null }>(leitura);
  if (!estado?.doPar) return { erro: 'nao_encontrado' };
  if (estado.existe) {
    const linha = primeira<LinhaDeAcerto>(gravado);
    if (!linha) return { erro: 'acerto_ja_salvo' };
    const acerto = acertoDa(linha);
    if (mudou(gravou)) return { acerto, criado: true };
    return acerto.de === novo.de && acerto.para === novo.para && acerto.valor === novo.valor
      ? { acerto, criado: false }
      : { erro: 'acerto_ja_salvo', acerto };
  }
  const { divida: agora, moeda } = estado;
  if (agora !== novo.dividaVista || moeda !== novo.moedaVista) return { erro: 'saldo_mudou', divida: agora, moeda };
  return { erro: 'limite_de_acertos' };
}

/** Marca como desfeito: sai das contas e continua no banco, com o primeiro que desfez. false: a pessoa não o vê. */
export async function desfazerAcerto(
  db: D1Database,
  viagemId: string,
  userId: string,
  acertoId: string,
): Promise<boolean> {
  const valores = [viagemId, userId, acertoId];
  const [visivel] = await db.batch([
    comando(db, `SELECT 1 FROM acerto a WHERE a.id = ?3 AND ${VEJO_ACERTO}`, valores),
    comando(
      db,
      `UPDATE acerto AS a SET cancelado_em = ${AGORA}, cancelado_por = ?2
       WHERE a.id = ?3 AND a.cancelado_em IS NULL AND ${VEJO_ACERTO}`,
      valores,
    ),
  ]);
  return visivel?.results.length === 1;
}

/**
 * Para o aviso de quem vai remover `alvoId` da viagem: ele deve ou tem a receber de alguém que não é quem pede? Sem nomes
 * nem valores. null se quem pede não é o criador, ou se `alvoId` não é outro membro ativo.
 */
export async function contasComOutros(
  db: D1Database,
  viagemId: string,
  userId: string,
  alvoId: string,
): Promise<boolean | null> {
  const linha = await comando(
    db,
    `SELECT ${temParAberto('?3', '?2')} AS abertas FROM ${ACESSO} AND v.criador_id = ?2 AND ?3 <> ?2 AND ${ATIVO('?3')}`,
    [viagemId, userId, alvoId],
  ).first<{ abertas: number }>();
  return linha && linha.abertas === 1;
}
