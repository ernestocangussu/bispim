// Viagens e membros (F14). A permissão é conferida no mesmo SQL que lê ou grava. Nas escritas, a primeira
// consulta do batch lê o papel de quem pede e só explica a recusa; quem decide é a condição do comando.
import { CONVITE_VALIDADE_MS } from '../shared/convite';
import { CONVITES_PENDENTES_MAX, VIAGENS_MAX, type Papel } from '../shared/viagem';
import { AGORA, apagarConvitesSemDireito, hashToken, PENDENTE } from './convite';
import { temParAberto } from './saldos';

export type Recusa =
  | 'nao_encontrado'
  | 'sem_permissao'
  | 'datas_invalidas'
  | 'ha_outros_membros'
  | 'ha_saldo_aberto'
  | 'criador_precisa_transferir'
  | 'limite_de_convites'
  | 'nao_e_membro_ativo'
  | 'limite_de_viagens'
  /** O id da viagem nova já é de uma que existe. Não diz de quem. */
  | 'ja_salvo';

/** `eu` é a pessoa ?2, membro ativo da viagem `v`. */
export const EU = `viagem v JOIN membro eu ON eu.viagem_id = v.id AND eu.user_id = ?2 AND eu.saiu_em IS NULL`;
/** `eu` é a pessoa ?2, membro ativo da viagem ?1. Sem linha, a viagem não existe para ela. */
export const ACESSO = `${EU}
  WHERE v.id = ?1`;
/** ?2 é o criador da viagem ?1. */
export const SOU_CRIADOR = `EXISTS (SELECT 1 FROM ${ACESSO} AND v.criador_id = ?2)`;
const POSSO_CONVIDAR = `EXISTS (SELECT 1 FROM ${ACESSO} AND (v.criador_id = ?2 OR v.membros_convidam = 1))`;
const ATIVOS = `(SELECT count(*) FROM membro WHERE viagem_id = ?1 AND saiu_em IS NULL)`;

const papelDe = (criador: number): Papel => (criador ? 'criador' : 'membro');

interface Acesso {
  criador: number;
  membrosConvidam: number;
}

const lerAcesso = (db: D1Database, viagemId: string, userId: string, extra = '', ...valores: unknown[]) =>
  db
    .prepare(
      `SELECT v.criador_id = ?2 AS criador, v.membros_convidam AS membrosConvidam ${extra && `, ${extra}`} FROM ${ACESSO}`,
    )
    .bind(viagemId, userId, ...valores);

export const primeira = <T>(resultado: D1Result | undefined) => resultado?.results[0] as T | undefined;
export const mudou = (resultado: D1Result | undefined) => (resultado?.meta.changes ?? 0) > 0;

// ---- Viagem ----

export async function listarViagens(db: D1Database, userId: string) {
  const { results } = await db
    .prepare(
      `SELECT v.id, v.nome, v.data_inicio AS dataInicio, v.data_fim AS dataFim, v.criador_id = ?1 AS criador,
         (SELECT count(*) FROM membro m WHERE m.viagem_id = v.id AND m.saiu_em IS NULL) AS membros
       FROM membro eu JOIN viagem v ON v.id = eu.viagem_id
       WHERE eu.user_id = ?1 AND eu.saiu_em IS NULL ORDER BY v.data_inicio, v.id`,
    )
    .bind(userId)
    .all<{ id: string; nome: string; dataInicio: string; dataFim: string; criador: number; membros: number }>();
  return results.map(({ criador, membros, ...viagem }) => ({ ...viagem, papel: papelDe(criador), membros }));
}

/**
 * Id da viagem nova, com a pessoa como criador e membro, ou a recusa. `id`: o criado no aparelho; repetir o pedido não muda
 * nada.
 */
export async function criarViagem(
  db: D1Database,
  userId: string,
  { id = crypto.randomUUID(), ...dados }: { id?: string; nome: string; dataInicio: string; dataFim: string },
): Promise<{ id: string } | Recusa> {
  const [leitura, criada] = await db.batch([
    db.prepare(`SELECT EXISTS (SELECT 1 FROM viagem WHERE id = ?1) AS usado`).bind(id),
    db
      .prepare(
        `INSERT INTO viagem (id, nome, data_inicio, data_fim, criador_id, criado_em, atualizado_em)
         SELECT ?1, ?3, ?4, ?5, ?2, ${AGORA}, ${AGORA}
         WHERE (SELECT count(*) FROM viagem WHERE criador_id = ?2) < ${VIAGENS_MAX}
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(id, userId, dados.nome, dados.dataInicio, dados.dataFim),
    // Logo depois da viagem: `changes()` diz se ela acabou de entrar. Os membros de uma que já existia não mudam.
    db
      .prepare(
        `INSERT INTO membro (viagem_id, user_id, entrou_em)
         SELECT id, criador_id, criado_em FROM viagem WHERE id = ?1 AND changes() > 0`,
      )
      .bind(id),
  ]);
  if (mudou(criada)) return { id };
  return primeira<{ usado: number }>(leitura)?.usado ? 'ja_salvo' : 'limite_de_viagens';
}

export async function abrirViagem(db: D1Database, viagemId: string, userId: string) {
  const [viagem, membros, capa] = await db.batch([
    lerAcesso(db, viagemId, userId, 'v.id, v.nome, v.data_inicio AS dataInicio, v.data_fim AS dataFim'),
    db
      .prepare(
        `SELECT u.id, u.name AS nome, u.id = v.criador_id AS criador
         FROM membro m JOIN viagem v ON v.id = m.viagem_id JOIN "user" u ON u.id = m.user_id
         WHERE m.viagem_id = ?1 AND m.saiu_em IS NULL AND EXISTS (SELECT 1 FROM ${ACESSO})
         ORDER BY m.entrou_em, m.user_id`,
      )
      .bind(viagemId, userId),
    db
      .prepare(
        `SELECT id, cidade, lat, lng, largura_km AS larguraKm FROM capa
         WHERE viagem_id = ?1 AND EXISTS (SELECT 1 FROM ${ACESSO})`,
      )
      .bind(viagemId, userId),
  ]);
  const v = primeira<Acesso & { id: string; nome: string; dataInicio: string; dataFim: string }>(viagem);
  if (!v) return null;
  return {
    id: v.id,
    nome: v.nome,
    dataInicio: v.dataInicio,
    dataFim: v.dataFim,
    papel: papelDe(v.criador),
    membrosConvidam: !!v.membrosConvidam,
    podeConvidar: !!v.criador || !!v.membrosConvidam,
    membros: (membros?.results as { id: string; nome: string; criador: number }[]).map((m) => ({
      id: m.id,
      nome: m.nome,
      papel: papelDe(m.criador),
    })),
    // null: a foto padrão.
    capa: capa?.results[0] ?? null,
  };
}

export interface Edicao {
  /** Só ao criar: o id criado no aparelho. */
  id?: string;
  nome?: string;
  dataInicio?: string;
  dataFim?: string;
  membrosConvidam?: boolean;
}

export async function editarViagem(
  db: D1Database,
  viagemId: string,
  userId: string,
  edicao: Edicao,
): Promise<Recusa | null> {
  const { nome = null, dataInicio = null, dataFim = null, membrosConvidam } = edicao;
  const convidam = membrosConvidam === undefined ? null : Number(membrosConvidam);
  const [leitura, gravou] = await db.batch([
    lerAcesso(db, viagemId, userId),
    // As datas são conferidas aqui porque o pedido pode trazer só uma delas.
    db
      .prepare(
        `UPDATE viagem SET nome = coalesce(?3, nome), data_inicio = coalesce(?4, data_inicio),
           data_fim = coalesce(?5, data_fim), membros_convidam = coalesce(?6, membros_convidam), atualizado_em = ${AGORA}
         WHERE id = ?1 AND ${SOU_CRIADOR} AND coalesce(?4, data_inicio) <= coalesce(?5, data_fim)`,
      )
      .bind(viagemId, userId, nome, dataInicio, dataFim, convidam),
    apagarConvitesSemDireito(db, viagemId),
  ]);
  const acesso = primeira<Acesso>(leitura);
  if (!acesso) return 'nao_encontrado';
  if (!acesso.criador) return 'sem_permissao';
  return mudou(gravou) ? null : 'datas_invalidas';
}

/**
 * Quem pede deve a alguém da viagem, ou tem a receber (F05). Só os pares dele, que ele vê e pode resolver: com os dos
 * outros, a viagem ficaria presa para sempre se duas pessoas que saíram se devessem.
 */
const TENHO_SALDO = temParAberto('?2');

/**
 * Exclui a viagem e devolve as chaves no KV dos anexos e da capa que saíram com ela (para apagar depois da resposta).
 * As chaves são lidas com a mesma condição do DELETE, na mesma transação: numa recusa, nenhuma chave sai daqui.
 */
export async function excluirViagem(
  db: D1Database,
  viagemId: string,
  userId: string,
): Promise<Recusa | { chaves: string[] }> {
  const pode = `${SOU_CRIADOR} AND ${ATIVOS} = 1 AND NOT ${TENHO_SALDO}`;
  const [leitura, arquivos, apagou] = await db.batch([
    lerAcesso(db, viagemId, userId, `${ATIVOS} AS ativos`),
    db
      .prepare(
        `WITH pode AS (SELECT 1 WHERE ${pode})
         SELECT chave FROM anexo WHERE viagem_id = ?1 AND EXISTS (SELECT 1 FROM pode)
         UNION ALL SELECT chave_claro FROM capa WHERE viagem_id = ?1 AND EXISTS (SELECT 1 FROM pode)
         UNION ALL SELECT chave_escuro FROM capa WHERE viagem_id = ?1 AND EXISTS (SELECT 1 FROM pode)`,
      )
      .bind(viagemId, userId),
    // Membros, convites, reservas, anexos, capa, gastos, pagamentos e checklist saem junto (FK em cascata).
    db.prepare(`DELETE FROM viagem WHERE id = ?1 AND ${pode}`).bind(viagemId, userId),
  ]);
  const acesso = primeira<Acesso & { ativos: number }>(leitura);
  if (!acesso) return 'nao_encontrado';
  if (!acesso.criador) return 'sem_permissao';
  if (!mudou(apagou)) return acesso.ativos > 1 ? 'ha_outros_membros' : 'ha_saldo_aberto';
  return { chaves: (arquivos?.results as { chave: string }[]).map((a) => a.chave) };
}

// ---- Convites ----

function sortearToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export async function convidar(
  db: D1Database,
  viagemId: string,
  userId: string,
): Promise<{ id: string; token: string; expiraEm: number } | Recusa> {
  const id = crypto.randomUUID();
  const token = sortearToken();
  const [leitura, criado] = await db.batch([
    lerAcesso(db, viagemId, userId),
    db
      .prepare(
        `INSERT INTO convite (id, token_hash, criado_em, expira_em, viagem_id, criado_por)
         SELECT ?3, ?4, ${AGORA}, ${AGORA} + ${CONVITE_VALIDADE_MS}, ?1, ?2 WHERE ${POSSO_CONVIDAR}
           AND (SELECT count(*) FROM convite c WHERE c.viagem_id = ?1 AND ${PENDENTE}) < ${CONVITES_PENDENTES_MAX}
         RETURNING expira_em AS expiraEm`,
      )
      .bind(viagemId, userId, id, await hashToken(token)),
  ]);
  const acesso = primeira<Acesso>(leitura);
  if (!acesso) return 'nao_encontrado';
  if (!acesso.criador && !acesso.membrosConvidam) return 'sem_permissao';
  const convite = primeira<{ expiraEm: number }>(criado);
  return convite ? { id, token, expiraEm: convite.expiraEm } : 'limite_de_convites';
}

/** Convites pendentes que a pessoa pode ver: o criador, todos; membro, os que criou. null se não participa. */
export async function listarConvites(db: D1Database, viagemId: string, userId: string) {
  const [leitura, convites] = await db.batch([
    lerAcesso(db, viagemId, userId),
    db
      .prepare(
        `SELECT c.id, c.criado_por AS criadoPor, c.expira_em AS expiraEm FROM convite c
         WHERE c.viagem_id = ?1 AND ${PENDENTE}
           AND EXISTS (SELECT 1 FROM ${ACESSO} AND (v.criador_id = ?2 OR c.criado_por = ?2))
         ORDER BY c.criado_em, c.id`,
      )
      .bind(viagemId, userId),
  ]);
  return leitura?.results.length ? (convites?.results ?? []) : null;
}

export async function cancelarConvite(
  db: D1Database,
  viagemId: string,
  userId: string,
  conviteId: string,
): Promise<Recusa | null> {
  const { meta } = await db
    .prepare(
      `DELETE FROM convite AS c WHERE c.id = ?3 AND c.viagem_id = ?1 AND ${PENDENTE}
         AND EXISTS (SELECT 1 FROM ${ACESSO} AND (v.criador_id = ?2 OR c.criado_por = ?2))`,
    )
    .bind(viagemId, userId, conviteId)
    .run();
  return meta.changes > 0 ? null : 'nao_encontrado';
}

export async function cancelarTodos(db: D1Database, viagemId: string, userId: string): Promise<Recusa | null> {
  const [leitura] = await db.batch([
    lerAcesso(db, viagemId, userId),
    db
      .prepare(`DELETE FROM convite AS c WHERE c.viagem_id = ?1 AND ${PENDENTE} AND ${SOU_CRIADOR}`)
      .bind(viagemId, userId),
  ]);
  const acesso = primeira<Acesso>(leitura);
  if (!acesso) return 'nao_encontrado';
  return acesso.criador ? null : 'sem_permissao';
}

// ---- Membros ----

/** Remove `alvoId`; com o próprio id, sai da viagem. */
export async function removerMembro(
  db: D1Database,
  viagemId: string,
  userId: string,
  alvoId: string,
): Promise<Recusa | null> {
  const [leitura] = await db.batch([
    lerAcesso(
      db,
      viagemId,
      userId,
      'EXISTS (SELECT 1 FROM membro WHERE viagem_id = ?1 AND user_id = ?3) AS alvoExiste',
      alvoId,
    ),
    db
      .prepare(
        `UPDATE membro SET saiu_em = ${AGORA} WHERE viagem_id = ?1 AND user_id = ?3 AND saiu_em IS NULL
           AND EXISTS (SELECT 1 FROM ${ACESSO} AND v.criador_id <> ?3 AND (v.criador_id = ?2 OR ?2 = ?3))`,
      )
      .bind(viagemId, userId, alvoId),
    apagarConvitesSemDireito(db, viagemId),
  ]);
  const acesso = primeira<Acesso & { alvoExiste: number }>(leitura);
  if (!acesso) return 'nao_encontrado';
  if (alvoId === userId) return acesso.criador ? 'criador_precisa_transferir' : null;
  if (!acesso.criador) return 'sem_permissao';
  return acesso.alvoExiste ? null : 'nao_encontrado';
}

export async function transferirViagem(
  db: D1Database,
  viagemId: string,
  userId: string,
  alvoId: string,
): Promise<Recusa | null> {
  const alvoAtivo = `EXISTS (SELECT 1 FROM membro WHERE viagem_id = ?1 AND user_id = ?3 AND saiu_em IS NULL)`;
  const [leitura, transferiu] = await db.batch([
    lerAcesso(db, viagemId, userId, `${alvoAtivo} AS alvoAtivo`, alvoId),
    db
      .prepare(
        `UPDATE viagem SET criador_id = ?3, atualizado_em = ${AGORA} WHERE id = ?1 AND ?3 <> ?2 AND ${SOU_CRIADOR} AND ${alvoAtivo}
           AND (SELECT count(*) FROM viagem WHERE criador_id = ?3 AND id <> ?1) < ${VIAGENS_MAX}`,
      )
      .bind(viagemId, userId, alvoId),
    apagarConvitesSemDireito(db, viagemId),
  ]);
  const acesso = primeira<Acesso & { alvoAtivo: number }>(leitura);
  if (!acesso) return 'nao_encontrado';
  if (!acesso.criador) return 'sem_permissao';
  if (!acesso.alvoAtivo) return 'nao_e_membro_ativo';
  if (alvoId === userId) return null; // já é o criador: nada muda
  return mudou(transferiu) ? null : 'limite_de_viagens';
}
