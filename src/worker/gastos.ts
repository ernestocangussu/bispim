// Gastos do grupo (F05): ler e lançar; corrigir, excluir e restaurar estão em mudancas-gasto.ts. Só quem pagou e quem está na divisão veem um gasto, e nem o criador da viagem vê os outros: o
// filtro está no SQL de cada comando. Como no resto do app, a permissão é conferida no mesmo SQL que grava; as leituras do
// batch só explicam a recusa.
import { converter, GASTOS_POR_VIAGEM_MAX, mesmasPartes, partesDe, soDeQuemPagou, valorAceito } from '../shared/gasto';
import type { Acerto, DadosDoGasto, Gasto, GastoTirado, Moeda } from '../shared/gasto';
import { acertoDa, LINHA_DE_ACERTO, VEJO_ACERTO, type LinhaDeAcerto } from './acertos';
import { AGORA } from './convite';
import { cotacaoGravada } from './cotacao';
import { ATIVO, comando } from './reservas';
import { MOEDA_DO_GRUPO } from './saldos';
import { ACESSO, mudou, primeira } from './viagens';

const QUEM = `SELECT 1 AS membro FROM ${ACESSO}`;

const PARTE_MINHA = (dados: string) => `json_extract(${dados}, '$.partes.' || json_quote(?2))`;

/** A pessoa ?2, membro ativo da viagem ?1, está no gasto `g`: pagou ou está na divisão. */
export const VEJO = `g.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO})
  AND (g.pagador_id = ?2 OR EXISTS (SELECT 1 FROM gasto_parte minha WHERE minha.gasto_id = g.id AND minha.user_id = ?2))`;
/** Estes dados de um gasto (JSON de DadosDoGasto) têm a pessoa ?2, como quem pagou ou na divisão. */
export const ESTAVA = (dados: string) =>
  `(json_extract(${dados}, '$.pagador') = ?2 OR ${PARTE_MINHA(dados)} IS NOT NULL)`;

const QUANTOS = `(SELECT count(*) FROM gasto WHERE viagem_id = ?1)`;
const TIRADOS_MAX = 20;

export interface Linha extends Omit<Gasto, 'informado' | 'editado' | 'partes' | 'excluido'> {
  informado: number;
  editado: number;
  /** JSON. */
  partes: string;
  excluidoPor: string | null;
  excluidoEm: number | null;
}

export const LINHA = `SELECT g.id, g.criado_por AS criadoPor, g.pagador_id AS pagador, g.descricao, g.dia, g.moeda, g.valor,
    g.moeda_total AS moedaTotal, g.total, g.taxa_dia AS taxaDia, g.total_informado AS informado, g.rev,
    g.criado_em AS criadoEm, g.excluido_por AS excluidoPor, g.excluido_em AS excluidoEm,
    EXISTS (SELECT 1 FROM gasto_versao e WHERE e.gasto_id = g.id AND e.acao = 'editou') AS editado,
    (SELECT json_group_object(p.user_id, p.valor) FROM gasto_parte p WHERE p.gasto_id = g.id) AS partes
  FROM gasto g WHERE ${VEJO}`;

export const gastoDa = ({ informado, editado, partes, excluidoPor, excluidoEm, ...resto }: Linha): Gasto => ({
  ...resto,
  informado: !!informado,
  editado: !!editado,
  partes: JSON.parse(partes) as Record<string, number>,
  excluido: excluidoPor !== null && excluidoEm !== null ? { por: excluidoPor, em: excluidoEm } : null,
});

/**
 * Os gastos de que tiraram a pessoa: a última versão em que ela estava, com quem a tirou. Nada do que veio depois. Sem o
 * acesso à viagem, nenhuma linha.
 */
const TIRADOS = `SELECT g.id AS gastoId, v.por, u.name AS porNome, v.em, json_extract(v.dados, '$.descricao') AS descricao,
    json_extract(v.dados, '$.dia') AS dia, json_extract(v.dados, '$.moedaTotal') AS moeda,
    json_extract(v.dados, '$.total') AS total, json_extract(v.dados, '$.pagador') = ?2 AS pagou,
    ${PARTE_MINHA('v.dados')} AS parte
  FROM gasto g JOIN gasto_versao v ON v.gasto_id = g.id JOIN "user" u ON u.id = v.por
  WHERE g.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO}) AND g.pagador_id <> ?2
    AND NOT EXISTS (SELECT 1 FROM gasto_parte p WHERE p.gasto_id = g.id AND p.user_id = ?2)
    AND v.rev = (SELECT max(x.rev) FROM gasto_versao x WHERE x.gasto_id = g.id AND ${ESTAVA('x.dados')})
  ORDER BY v.em DESC, g.id LIMIT ${TIRADOS_MAX}`;

export async function souMembro(db: D1Database, viagemId: string, userId: string): Promise<boolean> {
  return (await comando(db, QUEM, [viagemId, userId]).first()) !== null;
}

// ---- Ler ----

export interface GastosDaViagem {
  /** null: o próximo gasto dividido escolhe. */
  moeda: Moeda | null;
  /** Os membros ativos e quem já saiu, se aparece num gasto ou num acerto que a pessoa vê. */
  pessoas: { id: string; nome: string; ativo: boolean }[];
  /** Só os da pessoa, do mais novo ao mais antigo, com os excluídos. */
  gastos: Gasto[];
  /** Só os da pessoa, do mais novo ao mais antigo, com os desfeitos. */
  acertos: Acerto[];
  /** Os gastos de que tiraram a pessoa, do mais novo ao mais antigo. Fora das contas. */
  tirados: GastoTirado[];
}

/** null se a pessoa não é membro ativo. */
export async function listarGastos(db: D1Database, viagemId: string, userId: string): Promise<GastosDaViagem | null> {
  const valores = [viagemId, userId];
  const [acesso, pessoas, gastos, acertos, tirados] = await db.batch([
    comando(db, `SELECT ${MOEDA_DO_GRUPO} AS moeda FROM ${ACESSO}`, valores),
    comando(
      db,
      `SELECT u.id, u.name AS nome, m.saiu_em IS NULL AS ativo FROM membro m JOIN "user" u ON u.id = m.user_id
       WHERE m.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO}) AND (m.saiu_em IS NULL
         OR EXISTS (SELECT 1 FROM acerto a WHERE ${VEJO_ACERTO} AND m.user_id IN (a.de, a.para))
         OR EXISTS (
         SELECT 1 FROM gasto g WHERE ${VEJO} AND (m.user_id IN (g.pagador_id, g.criado_por, g.excluido_por)
           OR EXISTS (SELECT 1 FROM gasto_parte p WHERE p.gasto_id = g.id AND p.user_id = m.user_id))))
       ORDER BY m.entrou_em, m.user_id`,
      valores,
    ),
    comando(db, `${LINHA} ORDER BY g.dia DESC, g.criado_em DESC, g.id DESC`, valores),
    comando(db, `${LINHA_DE_ACERTO} ORDER BY a.criado_em DESC, a.id DESC`, valores),
    comando(db, TIRADOS, valores),
  ]);
  const eu = primeira<{ moeda: Moeda | null }>(acesso);
  if (!eu) return null;
  return {
    moeda: eu.moeda,
    pessoas: (pessoas?.results as { id: string; nome: string; ativo: number }[]).map((p) => ({
      ...p,
      ativo: !!p.ativo,
    })),
    gastos: (gastos?.results as unknown as Linha[]).map(gastoDa),
    acertos: (acertos?.results as unknown as LinhaDeAcerto[]).map(acertoDa),
    tirados: (tirados?.results as (Omit<GastoTirado, 'pagou'> & { pagou: number })[]).map((x) => ({
      ...x,
      pagou: !!x.pagou,
    })),
  };
}

// ---- Lançar ----

/** O pedido já conferido por rotas-gastos.ts. */
export interface NovoGasto extends Pick<Gasto, 'id' | 'descricao' | 'dia' | 'moeda' | 'valor' | 'pagador'> {
  /** A divisão, sem repetir ninguém. */
  pessoas: string[];
  /** A moeda do grupo que a tela mostrou. Só não se usa no gasto de uma pessoa só. */
  moedaGrupo: Moeda | null;
  /** O que se divide, como a tela mostrou. */
  total: number;
  /** O total foi digitado, em vez de convertido. */
  informado: boolean;
  /**
   * Por valores: quanto cabe a cada um em `pessoas`, somando `total`. null: por igual. Ausente também é por igual, mas um
   * app de antes desta opção não sabe que o gasto que corrige é por valores: aí, a correção é recusada.
   */
  partes?: Record<string, number> | null;
}

export type RecusaGasto =
  | { erro: 'nao_encontrado' | 'valor_invalido' | 'pessoa_saiu' | 'sem_cotacao' | 'limite_de_gastos' }
  /** `gasto` só vai se a pessoa pode vê-lo. */
  | { erro: 'gasto_ja_salvo'; gasto?: Gasto }
  /** O total certo. */
  | { erro: 'total_mudou'; total: number; taxaDia: string | null }
  | { erro: 'moeda_do_grupo_mudou'; moeda: Moeda };

/** O que um pedido divide, e em que moeda. */
export interface Conversao extends Pick<Gasto, 'moedaTotal' | 'taxaDia' | 'informado'> {
  dividido: boolean;
  /** A conta não dá o que a tela mostrou, ou não dá para fazer. As outras recusas vêm antes desta. */
  recusa: RecusaGasto | null;
}

/** O pedido sem o id: o mesmo ao lançar e ao corrigir. */
export type PedidoDeGasto = Omit<NovoGasto, 'id'>;

/** `gravado`: o gasto que se corrige. Se ele foi convertido pela cotação e nada do que faz a conta mudou, vale a dele. */
export async function conferirTotal(db: D1Database, novo: PedidoDeGasto, gravado?: DadosDoGasto): Promise<Conversao> {
  const dividido = !soDeQuemPagou(novo.pagador, novo.pessoas);
  const moedaTotal = dividido && novo.moedaGrupo ? novo.moedaGrupo : novo.moeda;
  const conta = { dividido, moedaTotal, taxaDia: null, informado: false, recusa: null };
  const mudou = (total: number, taxaDia: string | null): RecusaGasto | null =>
    total === novo.total ? null : { erro: 'total_mudou', total, taxaDia };

  if (moedaTotal === novo.moeda) return { ...conta, recusa: mudou(novo.valor, null) };
  if (novo.informado) return { ...conta, informado: true };
  if (
    gravado?.informado === false &&
    gravado.valor === novo.valor &&
    gravado.moeda === novo.moeda &&
    gravado.dia === novo.dia &&
    gravado.moedaTotal === moedaTotal
  ) {
    const { total, taxaDia } = gravado;
    return { ...conta, taxaDia, recusa: mudou(total, taxaDia) };
  }
  // A cotação gravada não muda mais: pode ser lida antes do lote.
  const cotacao = await cotacaoGravada(db, novo.dia);
  if (!cotacao) return { ...conta, recusa: { erro: 'sem_cotacao' } };
  const { taxaDia } = cotacao;
  const total = converter(novo.valor, novo.moeda, moedaTotal, cotacao);
  return { ...conta, taxaDia, recusa: valorAceito(total) ? mudou(total, taxaDia) : { erro: 'valor_invalido' } };
}

/** O gasto gravado é o que este pedido deixaria? */
export function mesmoGasto(g: Gasto, novo: PedidoDeGasto, { moedaTotal, informado }: Conversao): boolean {
  return (
    g.pagador === novo.pagador &&
    g.descricao === novo.descricao &&
    g.dia === novo.dia &&
    g.moeda === novo.moeda &&
    g.valor === novo.valor &&
    g.moedaTotal === moedaTotal &&
    g.total === novo.total &&
    g.informado === informado &&
    mesmasPartes(g.partes, partesDe(novo, g.id))
  );
}

/**
 * Grava o gasto com as partes e, se é o primeiro dividido, a moeda do grupo, tudo num lote: ou entra inteiro, ou nada muda.
 * Repetir o mesmo pedido devolve o que já está gravado.
 */
export async function lancarGasto(
  db: D1Database,
  viagemId: string,
  userId: string,
  novo: NovoGasto,
): Promise<{ gasto: Gasto; criado: boolean } | RecusaGasto> {
  const conversao = await conferirTotal(db, novo);
  const { dividido, moedaTotal, taxaDia, informado, recusa: previa } = conversao;
  const valores = [
    viagemId,
    userId,
    novo.id,
    novo.pagador,
    novo.descricao,
    novo.dia,
    novo.moeda,
    novo.valor,
    moedaTotal,
    novo.total,
    taxaDia,
    Number(informado),
    JSON.stringify(partesDe(novo, novo.id)),
    JSON.stringify([novo.pagador, ...novo.pessoas]),
  ];
  const todosAtivos = `NOT EXISTS (SELECT 1 FROM json_each(?14) j WHERE NOT ${ATIVO('j.value')})`;
  const escritas = [
    comando(
      db,
      `INSERT INTO gasto (id, viagem_id, criado_por, pagador_id, descricao, dia, moeda, valor, moeda_total, total, taxa_dia,
         total_informado, rev, criado_em, atualizado_em)
       SELECT ?3, ?1, ?2, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 1, ${AGORA}, ${AGORA}
       WHERE EXISTS (SELECT 1 FROM ${ACESSO}) AND ${todosAtivos} AND ${QUANTOS} < ${GASTOS_POR_VIAGEM_MAX}
         ${dividido ? `AND coalesce(${MOEDA_DO_GRUPO}, ?9) = ?9` : ''}
       ON CONFLICT (id) DO NOTHING`,
      valores,
    ),
    // Logo depois do gasto: `changes()` diz se ele acabou de entrar.
    ...(dividido
      ? [
          comando(
            db,
            `UPDATE viagem SET moeda_gastos = ?9 WHERE id = ?1 AND changes() > 0 AND moeda_gastos IS NOT ?9`,
            valores,
          ),
        ]
      : []),
    // Um gasto que já existia tem as partes dele: um pedido repetido não acrescenta nenhuma.
    comando(
      db,
      `INSERT INTO gasto_parte (gasto_id, user_id, valor) SELECT ?3, j.key, j.value FROM json_each(?13) j
       WHERE EXISTS (SELECT 1 FROM gasto WHERE id = ?3) AND NOT EXISTS (SELECT 1 FROM gasto_parte WHERE gasto_id = ?3)`,
      valores,
    ),
  ];
  const resultados = await db.batch([
    ...(previa ? [] : escritas),
    comando(
      db,
      `SELECT EXISTS (SELECT 1 FROM gasto WHERE id = ?3) AS existe, ${todosAtivos} AS todosAtivos,
         ${MOEDA_DO_GRUPO} AS moeda, ${QUANTOS} AS quantos FROM ${ACESSO}`,
      valores,
    ),
    comando(db, `${LINHA} AND g.id = ?3`, valores),
  ]);
  const estado = primeira<{ existe: number; todosAtivos: number; moeda: Moeda | null; quantos: number }>(
    resultados.at(-2),
  );
  if (!estado) return { erro: 'nao_encontrado' };
  if (estado.existe) {
    const linha = primeira<Linha>(resultados.at(-1));
    if (!linha) return { erro: 'gasto_ja_salvo' };
    const gasto = gastoDa(linha);
    if (!previa && mudou(resultados[0])) return { gasto, criado: true };
    return gasto.criadoPor === userId && mesmoGasto(gasto, novo, conversao)
      ? { gasto, criado: false }
      : { erro: 'gasto_ja_salvo', gasto };
  }
  if (!estado.todosAtivos) return { erro: 'pessoa_saiu' };
  if (dividido && estado.moeda !== null && estado.moeda !== moedaTotal)
    return { erro: 'moeda_do_grupo_mudou', moeda: estado.moeda };
  return previa ?? { erro: 'limite_de_gastos' };
}
