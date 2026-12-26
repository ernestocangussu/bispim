// Gastos do grupo (F05). Só quem pagou e quem está na divisão veem um gasto, e nem o criador da viagem vê os outros: o
// filtro está no SQL de cada comando. Como no resto do app, a permissão é conferida no mesmo SQL que grava; as leituras do
// batch só explicam a recusa.
import { converter, GASTOS_POR_VIAGEM_MAX, repartir, soDeQuemPagou, valorAceito } from '../shared/gasto';
import type { Acerto, Gasto, Moeda } from '../shared/gasto';
import { acertoDa, LINHA_DE_ACERTO, VEJO_ACERTO, type LinhaDeAcerto } from './acertos';
import { AGORA } from './convite';
import { cotacaoGravada } from './cotacao';
import { ATIVO, comando } from './reservas';
import { ACESSO, mudou, primeira } from './viagens';

const QUEM = `SELECT 1 AS membro FROM ${ACESSO}`;

/** A pessoa ?2, membro ativo da viagem ?1, está no gasto `g`: pagou ou está na divisão. */
const VEJO = `g.viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO})
  AND (g.pagador_id = ?2 OR EXISTS (SELECT 1 FROM gasto_parte minha WHERE minha.gasto_id = g.id AND minha.user_id = ?2))`;
/** Quem exclui, entre os que veem. */
const POSSO_MUDAR = `?2 IN (g.criado_por, g.pagador_id)`;

/** Há gasto dividido valendo: alguém deve, ou deveu, a quem pagou. */
const HA_DIVIDIDO = `EXISTS (SELECT 1 FROM gasto g JOIN gasto_parte p ON p.gasto_id = g.id AND p.user_id <> g.pagador_id
  WHERE g.viagem_id = ?1 AND g.excluido_em IS NULL)`;
const HA_ACERTO = `EXISTS (SELECT 1 FROM acerto WHERE viagem_id = ?1 AND cancelado_em IS NULL)`;
/**
 * A moeda em que o grupo divide, travada enquanto houver gasto dividido ou acerto valendo; nula enquanto dá para escolher,
 * mesmo que `moeda_gastos` guarde a de um gasto excluído.
 */
const MOEDA_DO_GRUPO = `(SELECT moeda_gastos FROM viagem WHERE id = ?1 AND (${HA_DIVIDIDO} OR ${HA_ACERTO}))`;
const QUANTOS = `(SELECT count(*) FROM gasto WHERE viagem_id = ?1 AND excluido_em IS NULL)`;

interface Linha extends Omit<Gasto, 'informado' | 'partes' | 'excluido'> {
  informado: number;
  /** JSON. */
  partes: string;
  excluidoPor: string | null;
  excluidoEm: number | null;
}

const LINHA = `SELECT g.id, g.criado_por AS criadoPor, g.pagador_id AS pagador, g.descricao, g.dia, g.moeda, g.valor,
    g.moeda_total AS moedaTotal, g.total, g.taxa_dia AS taxaDia, g.total_informado AS informado, g.rev,
    g.criado_em AS criadoEm, g.excluido_por AS excluidoPor, g.excluido_em AS excluidoEm,
    (SELECT json_group_object(p.user_id, p.valor) FROM gasto_parte p WHERE p.gasto_id = g.id) AS partes
  FROM gasto g WHERE ${VEJO}`;

const gastoDa = ({ informado, partes, excluidoPor, excluidoEm, ...resto }: Linha): Gasto => ({
  ...resto,
  informado: !!informado,
  partes: JSON.parse(partes) as Record<string, number>,
  excluido: excluidoPor !== null && excluidoEm !== null ? { por: excluidoPor, em: excluidoEm } : null,
});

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
}

/** null se a pessoa não é membro ativo. */
export async function listarGastos(db: D1Database, viagemId: string, userId: string): Promise<GastosDaViagem | null> {
  const valores = [viagemId, userId];
  const [acesso, pessoas, gastos, acertos] = await db.batch([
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
}

export type RecusaGasto =
  | { erro: 'nao_encontrado' | 'valor_invalido' | 'pessoa_saiu' | 'sem_cotacao' | 'limite_de_gastos' }
  /** `gasto` só vai se a pessoa pode vê-lo. */
  | { erro: 'gasto_ja_salvo'; gasto?: Gasto }
  /** O total certo. */
  | { erro: 'total_mudou'; total: number; taxaDia: string | null }
  | { erro: 'moeda_do_grupo_mudou'; moeda: Moeda };

/** O gasto gravado é o que este pedido lançaria? */
function mesmoPedido(g: Gasto, novo: NovoGasto, moedaTotal: Moeda, informado: boolean, userId: string): boolean {
  return (
    g.criadoPor === userId &&
    g.pagador === novo.pagador &&
    g.descricao === novo.descricao &&
    g.dia === novo.dia &&
    g.moeda === novo.moeda &&
    g.valor === novo.valor &&
    g.moedaTotal === moedaTotal &&
    g.total === novo.total &&
    g.informado === informado &&
    Object.keys(g.partes).length === novo.pessoas.length &&
    novo.pessoas.every((p) => Object.hasOwn(g.partes, p))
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
  const dividido = !soDeQuemPagou(novo.pagador, novo.pessoas);
  const moedaTotal = dividido && novo.moedaGrupo ? novo.moedaGrupo : novo.moeda;
  const converte = moedaTotal !== novo.moeda;
  const informado = converte && novo.informado;

  // Do que não depende da viagem. As outras recusas vêm antes desta: a moeda do grupo pode ter mudado.
  let previa: RecusaGasto | null = null;
  let taxaDia: string | null = null;
  if (!converte) {
    if (novo.total !== novo.valor) previa = { erro: 'total_mudou', total: novo.valor, taxaDia };
  } else if (!informado) {
    // A cotação gravada não muda mais: pode ser lida antes do lote.
    const cotacao = await cotacaoGravada(db, novo.dia);
    const total = cotacao && converter(novo.valor, novo.moeda, moedaTotal, cotacao);
    taxaDia = cotacao?.taxaDia ?? null;
    if (total === null) previa = { erro: 'sem_cotacao' };
    else if (!valorAceito(total)) previa = { erro: 'valor_invalido' };
    else if (total !== novo.total) previa = { erro: 'total_mudou', total, taxaDia };
  }

  const partes = repartir(
    novo.total,
    novo.pessoas,
    novo.pessoas.map(() => 1),
    novo.id,
  );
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
    JSON.stringify(partes),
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
    return mesmoPedido(gasto, novo, moedaTotal, informado, userId)
      ? { gasto, criado: false }
      : { erro: 'gasto_ja_salvo', gasto };
  }
  if (!estado.todosAtivos) return { erro: 'pessoa_saiu' };
  if (dividido && estado.moeda !== null && estado.moeda !== moedaTotal)
    return { erro: 'moeda_do_grupo_mudou', moeda: estado.moeda };
  return previa ?? { erro: 'limite_de_gastos' };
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
  const [leitura, excluiu] = await db.batch([
    comando(
      db,
      `SELECT ${POSSO_MUDAR} AS posso, g.excluido_em IS NOT NULL AS excluido FROM gasto g WHERE g.id = ?3 AND ${VEJO}`,
      valores,
    ),
    comando(
      db,
      `UPDATE gasto AS g SET excluido_em = ${AGORA}, excluido_por = ?2, atualizado_em = ${AGORA}
       WHERE g.id = ?3 AND g.rev = ?4 AND g.excluido_em IS NULL AND ${POSSO_MUDAR} AND ${VEJO}`,
      valores,
    ),
  ]);
  const gasto = primeira<{ posso: number; excluido: number }>(leitura);
  if (!gasto) return 'nao_encontrado';
  if (!gasto.posso) return 'sem_permissao';
  if (rev === null) return 'corpo_invalido';
  return gasto.excluido || mudou(excluiu) ? null : 'gasto_mudou';
}
