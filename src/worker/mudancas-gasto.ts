// Corrigir, excluir e restaurar um gasto, e o histórico dele (F05, PR 3). Cada mudança é um lote só: guarda a versão de
// antes, muda e, por último, sobe a `rev`. Quem decide é o primeiro comando, com a `rev` que a pessoa viu, a permissão e as
// outras condições; os seguintes só andam se ele gravou. Assim, tirar alguém da divisão no meio do lote não muda quem pode.
import {
  ehPorIgual,
  MUDANCAS_POR_GASTO_MAX,
  partesDe,
  type DadosDoGasto,
  type Gasto,
  type Moeda,
  type VersaoDoGasto,
} from '../shared/gasto';
import { AGORA } from './convite';
import {
  conferirTotal,
  ESTAVA,
  gastoDa,
  LINHA,
  mesmoGasto,
  VEJO,
  type Linha,
  type PedidoDeGasto,
  type RecusaGasto,
} from './gastos';
import { ATIVO, comando } from './reservas';
import { MOEDA_DO_GRUPO } from './saldos';
import { mudou, primeira } from './viagens';

// Em todos os comandos: ?1 a viagem, ?2 quem pede, ?3 o gasto e ?4 a `rev` que a pessoa viu.

/** Quem muda, entre os que veem. */
const POSSO_MUDAR = `?2 IN (g.criado_por, g.pagador_id)`;
const posso = (g: Gasto, userId: string) => userId === g.criadoPor || userId === g.pagador;

/** O gasto `g` de agora, como fica guardado. */
const DADOS = `json_object('pagador', g.pagador_id, 'descricao', g.descricao, 'dia', g.dia, 'moeda', g.moeda,
    'valor', g.valor, 'moedaTotal', g.moeda_total, 'total', g.total, 'taxaDia', g.taxa_dia,
    'informado', json(iif(g.total_informado, 'true', 'false')),
    'partes', json((SELECT json_group_object(p.user_id, p.valor) FROM gasto_parte p WHERE p.gasto_id = g.id)))`;

/** O primeiro comando do lote. */
const guardar = (acao: VersaoDoGasto['acao'], condicao: string) =>
  `INSERT INTO gasto_versao (gasto_id, rev, dados, acao, por, em)
   SELECT g.id, g.rev, ${DADOS}, '${acao}', ?2, ${AGORA} FROM gasto g
   WHERE g.id = ?3 AND g.rev = ?4 AND ${POSSO_MUDAR} AND ${VEJO} AND ${condicao}`;
/** O primeiro comando gravou. Fora de um lote, nenhuma versão tem a `rev` de agora: a mudança que a guarda sobe a `rev`. */
const GUARDEI = `EXISTS (SELECT 1 FROM gasto_versao k JOIN gasto a ON a.id = k.gasto_id AND a.rev = k.rev
  WHERE k.gasto_id = ?3 AND k.rev = ?4)`;
/** O último. */
const mudar = (campos: string) =>
  `UPDATE gasto SET ${campos}, atualizado_em = ${AGORA}, rev = rev + 1 WHERE id = ?3 AND rev = ?4 AND ${GUARDEI}`;

const QUANTAS = `(SELECT count(*) FROM gasto_versao q WHERE q.gasto_id = g.id)`;
const CABE = `${QUANTAS} < ${MUDANCAS_POR_GASTO_MAX}`;
const DIVIDIDO = `EXISTS (SELECT 1 FROM gasto_parte d WHERE d.gasto_id = g.id AND d.user_id <> g.pagador_id)`;

type Mudanca = { dados: string; acao: VersaoDoGasto['acao'] };
/** O gasto, se a pessoa o vê, e a mudança dela que partiu de ?4. */
const agoraEMinha = (db: D1Database, valores: unknown[]) => [
  comando(db, `${LINHA} AND g.id = ?3`, valores),
  comando(db, `SELECT dados, acao FROM gasto_versao WHERE gasto_id = ?3 AND rev = ?4 AND por = ?2`, valores),
];
function lerAgora(gasto: D1Result | undefined, minha: D1Result | undefined, rev: number, acao: Mudanca['acao']) {
  const linha = primeira<Linha>(gasto);
  const mudanca = primeira<Mudanca>(minha);
  const g = linha ? gastoDa(linha) : null;
  // A última mudança do gasto é a que este pedido faria: ele pode estar sendo repetido.
  return { g, repetida: g?.rev === rev + 1 && mudanca?.acao === acao ? mudanca : null };
}

export type RecusaDeMudar =
  | RecusaGasto
  | { erro: 'sem_permissao' | 'limite_de_mudancas' | 'corpo_invalido' }
  /** O gasto de agora. */
  | { erro: 'gasto_mudou'; gasto: Gasto };

/** Para o pedido que não dá para ler: a recusa que vem antes dele; null se a pessoa pode mudar o gasto. */
export async function recusaDeAcesso(
  db: D1Database,
  viagemId: string,
  userId: string,
  gastoId: string,
): Promise<'nao_encontrado' | 'sem_permissao' | null> {
  const linha = await comando(db, `SELECT ${POSSO_MUDAR} AS posso FROM gasto g WHERE g.id = ?3 AND ${VEJO}`, [
    viagemId,
    userId,
    gastoId,
  ]).first<{ posso: number }>();
  return !linha ? 'nao_encontrado' : linha.posso ? null : 'sem_permissao';
}

// ---- Corrigir ----

/** Cada pessoa do pedido (?5) é membro ativo ou já está no gasto. */
const PESSOAS_OK = `NOT EXISTS (SELECT 1 FROM json_each(?5) j WHERE NOT (${ATIVO('j.value')} OR j.value = g.pagador_id
  OR EXISTS (SELECT 1 FROM gasto_parte q WHERE q.gasto_id = g.id AND q.user_id = j.value)))`;

/** Repetir o mesmo pedido, com a mesma `rev`, devolve o gasto como ele ficou. */
export async function editarGasto(
  db: D1Database,
  viagemId: string,
  userId: string,
  gastoId: string,
  rev: number,
  novo: PedidoDeGasto,
): Promise<{ gasto: Gasto } | RecusaDeMudar> {
  const quem = [viagemId, userId, gastoId, rev];
  const [antes, minhaAntes] = await db.batch(agoraEMinha(db, quem));
  const { g, repetida } = lerAgora(antes, minhaAntes, rev, 'editou');
  if (!g) return { erro: 'nao_encontrado' };
  // O gasto na `rev` que a pessoa viu: é dele que a conversão pode ser mantida.
  const visto = g.rev === rev ? g : repetida && (JSON.parse(repetida.dados) as DadosDoGasto);
  const conversao = visto && (await conferirTotal(db, novo, visto));
  // Compara com o gravado, também no total, e não com a conta: a cotação do dia pode não estar mais no banco.
  const jaFeito = (de: ReturnType<typeof lerAgora>): boolean =>
    de.g !== null && de.repetida !== null && !de.g.excluido && !!conversao && mesmoGasto(de.g, novo, conversao);
  // Antes da permissão: quem passou o gasto a outra pessoa pode já não ter a de repetir.
  if (jaFeito({ g, repetida })) return { gasto: g };
  if (!posso(g, userId)) return { erro: 'sem_permissao' };
  if (g.rev !== rev || g.excluido || !conversao) return { erro: 'gasto_mudou', gasto: g };
  // Um app que não conhece a divisão por valores a apagaria sem a pessoa ver.
  if (novo.partes === undefined && !ehPorIgual(g.total, g.partes, g.id)) return { erro: 'corpo_invalido' };

  const { dividido, moedaTotal, taxaDia, informado, recusa } = conversao;
  const valores = [
    ...quem,
    JSON.stringify([novo.pagador, ...novo.pessoas]),
    moedaTotal,
    JSON.stringify(partesDe(novo, gastoId)),
    novo.pagador,
    novo.descricao,
    novo.dia,
    novo.moeda,
    novo.valor,
    novo.total,
    taxaDia,
    Number(informado),
  ];
  const daMoeda = dividido ? `AND coalesce(${MOEDA_DO_GRUPO}, ?6) = ?6` : '';
  const escritas = [
    guardar('editou', `g.excluido_em IS NULL AND ${CABE} AND ${PESSOAS_OK} ${daMoeda}`),
    `DELETE FROM gasto_parte WHERE gasto_id = ?3 AND ${GUARDEI}`,
    `INSERT INTO gasto_parte (gasto_id, user_id, valor)
     SELECT ?3, j.key, j.value FROM json_each(?7) j WHERE ${GUARDEI}`,
    ...(dividido
      ? [`UPDATE viagem SET moeda_gastos = ?6 WHERE id = ?1 AND moeda_gastos IS NOT ?6 AND ${GUARDEI}`]
      : []),
    mudar(`pagador_id = ?8, descricao = ?9, dia = ?10, moeda = ?11, valor = ?12, moeda_total = ?6, total = ?13,
       taxa_dia = ?14, total_informado = ?15`),
  ];
  const resultados = await db.batch([
    ...(recusa ? [] : escritas.map((sql) => comando(db, sql, valores))),
    ...agoraEMinha(db, quem),
    comando(
      db,
      `SELECT ${CABE} AS cabe, ${PESSOAS_OK} AS pessoasOk, ${MOEDA_DO_GRUPO} AS moeda FROM gasto g
       WHERE g.id = ?3 AND ${VEJO}`,
      valores,
    ),
  ]);
  const depois = lerAgora(resultados.at(-3), resultados.at(-2), rev, 'editou');
  const estado = primeira<{ cabe: number; pessoasOk: number; moeda: Moeda | null }>(resultados.at(-1));
  const { g: agora } = depois;
  if (!agora || !estado) return { erro: 'nao_encontrado' };
  if ((!recusa && mudou(resultados[0])) || jaFeito(depois)) return { gasto: agora };
  // Outro pedido pode ter entrado entre a leitura e o lote.
  if (!posso(agora, userId)) return { erro: 'sem_permissao' };
  if (agora.rev !== rev) return { erro: 'gasto_mudou', gasto: agora };
  if (!estado.cabe) return { erro: 'limite_de_mudancas' };
  if (!estado.pessoasOk) return { erro: 'pessoa_saiu' };
  if (dividido && estado.moeda !== null && estado.moeda !== moedaTotal)
    return { erro: 'moeda_do_grupo_mudou', moeda: estado.moeda };
  return recusa ?? { erro: 'gasto_mudou', gasto: agora };
}

// ---- Excluir ----

export type RecusaDeExcluirGasto = 'nao_encontrado' | 'sem_permissao' | 'corpo_invalido' | 'gasto_mudou';

/** Marca o gasto como excluído: ele sai das contas e continua no banco. `rev` null: o corpo do pedido não vale. */
export async function excluirGasto(
  db: D1Database,
  viagemId: string,
  userId: string,
  gastoId: string,
  rev: number | null,
): Promise<RecusaDeExcluirGasto | null> {
  const valores = [viagemId, userId, gastoId, rev];
  const [leitura, excluiu] = await db.batch(
    [
      `SELECT ${POSSO_MUDAR} AS posso, g.excluido_em IS NOT NULL AS excluido FROM gasto g WHERE g.id = ?3 AND ${VEJO}`,
      guardar('excluiu', 'g.excluido_em IS NULL'),
      mudar(`excluido_por = ?2, excluido_em = (SELECT em FROM gasto_versao WHERE gasto_id = ?3 AND rev = ?4)`),
    ].map((sql) => comando(db, sql, valores)),
  );
  const gasto = primeira<{ posso: number; excluido: number }>(leitura);
  if (!gasto) return 'nao_encontrado';
  if (!gasto.posso) return 'sem_permissao';
  if (rev === null) return 'corpo_invalido';
  return gasto.excluido || mudou(excluiu) ? null : 'gasto_mudou';
}

// ---- Restaurar ----

/** O gasto excluído volta às contas como estava, também com quem já saiu da viagem. Repetir devolve o que ficou. */
export async function restaurarGasto(
  db: D1Database,
  viagemId: string,
  userId: string,
  gastoId: string,
  rev: number,
): Promise<{ gasto: Gasto } | RecusaDeMudar> {
  const valores = [viagemId, userId, gastoId, rev];
  const moedaOk = `(NOT ${DIVIDIDO} OR coalesce(${MOEDA_DO_GRUPO}, g.moeda_total) = g.moeda_total)`;
  const [guardou, ...resto] = await db.batch([
    ...[
      guardar('restaurou', `g.excluido_em IS NOT NULL AND ${CABE} AND ${moedaOk}`),
      // Sem gasto dividido nem pagamento valendo, vale de novo a moeda deste.
      `UPDATE viagem SET moeda_gastos = (SELECT moeda_total FROM gasto WHERE id = ?3)
       WHERE id = ?1 AND ${GUARDEI} AND EXISTS (SELECT 1 FROM gasto g WHERE g.id = ?3 AND ${DIVIDIDO})`,
      mudar(`excluido_em = NULL, excluido_por = NULL`),
    ].map((sql) => comando(db, sql, valores)),
    ...agoraEMinha(db, valores),
    comando(db, `SELECT ${CABE} AS cabe, ${MOEDA_DO_GRUPO} AS moeda FROM gasto g WHERE g.id = ?3 AND ${VEJO}`, valores),
  ]);
  const { g, repetida } = lerAgora(resto.at(-3), resto.at(-2), rev, 'restaurou');
  const estado = primeira<{ cabe: number; moeda: Moeda | null }>(resto.at(-1));
  if (!g || !estado) return { erro: 'nao_encontrado' };
  if (mudou(guardou) || repetida) return { gasto: g };
  if (!posso(g, userId)) return { erro: 'sem_permissao' };
  if (g.rev !== rev || !g.excluido) return { erro: 'gasto_mudou', gasto: g };
  if (!estado.cabe) return { erro: 'limite_de_mudancas' };
  return estado.moeda ? { erro: 'moeda_do_grupo_mudou', moeda: estado.moeda } : { erro: 'gasto_mudou', gasto: g };
}

// ---- Histórico ----

export interface HistoricoDoGasto {
  /** Só quem aparece nas versões devolvidas. */
  pessoas: { id: string; nome: string }[];
  /** Da mais nova à mais antiga. */
  versoes: VersaoDoGasto[];
}

/** Cada mudança do gasto, sem o lado em que a pessoa não estava; sem os dois, a mudança não aparece. */
const VISIVEIS = `WITH todas AS (
    SELECT h.rev, h.acao, h.por, h.em, h.dados AS antes, coalesce(lead(h.dados) OVER (ORDER BY h.rev), ${DADOS}) AS depois
    FROM gasto g JOIN gasto_versao h ON h.gasto_id = g.id WHERE g.id = ?3 AND ${VEJO}
  ), visiveis AS (
    SELECT rev, acao, por, em, iif(${ESTAVA('antes')}, antes, NULL) AS antes, iif(${ESTAVA('depois')}, depois, NULL) AS depois
    FROM todas WHERE ${ESTAVA('antes')} OR ${ESTAVA('depois')}
  )`;

/** null se a pessoa não vê o gasto. */
export async function versoesDoGasto(
  db: D1Database,
  viagemId: string,
  userId: string,
  gastoId: string,
): Promise<HistoricoDoGasto | null> {
  const [visivel, versoes, pessoas] = await db.batch(
    [
      `SELECT 1 FROM gasto g WHERE g.id = ?3 AND ${VEJO}`,
      `${VISIVEIS} SELECT * FROM visiveis ORDER BY rev DESC`,
      `${VISIVEIS}, lados AS (
         SELECT antes AS dados FROM visiveis WHERE antes IS NOT NULL
         UNION SELECT depois FROM visiveis WHERE depois IS NOT NULL
       )
       SELECT u.id, u.name AS nome FROM "user" u WHERE u.id IN (
         SELECT por FROM visiveis
         UNION SELECT json_extract(dados, '$.pagador') FROM lados
         UNION SELECT j.key FROM lados, json_each(lados.dados, '$.partes') j
       ) ORDER BY u.name, u.id`,
    ].map((sql) => comando(db, sql, [viagemId, userId, gastoId])),
  );
  if (!primeira(visivel)) return null;
  type Guardada = Omit<VersaoDoGasto, 'antes' | 'depois'> & { antes: string | null; depois: string | null };
  const ler = (dados: string | null) => (dados === null ? null : (JSON.parse(dados) as DadosDoGasto));
  return {
    pessoas: pessoas?.results as HistoricoDoGasto['pessoas'],
    versoes: (versoes?.results as Guardada[]).map((v) => ({ ...v, antes: ler(v.antes), depois: ler(v.depois) })),
  };
}
