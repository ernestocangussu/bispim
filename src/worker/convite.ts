// Convite para criar conta (F02) ou para entrar numa viagem (F14): o banco guarda só o hash SHA-256 do token.
import { normalizarToken } from '../shared/convite';
import { MEMBROS_MAX } from '../shared/viagem';

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Hash do token se o formato for válido; null se não for um token possível. */
export async function hashDoConvite(bruto: unknown): Promise<string | null> {
  const token = normalizarToken(bruto);
  return token ? hashToken(token) : null;
}

// ---- Condições em SQL sobre uma linha `c` de `convite` ----

/**
 * Agora, em ms, pelo relógio do banco. O D1 executa um batch por vez: assim, a ordem entre `criado_em` do
 * convite e `saiu_em` do membro é a ordem em que os dois foram gravados.
 */
export const AGORA = `CAST(unixepoch('subsec') * 1000 AS INTEGER)`;

/** Quem convidou ainda pode convidar? Falso no convite do terminal, que não tem viagem. */
const AUTOR_PODE = `EXISTS (SELECT 1 FROM viagem v
  JOIN membro autor ON autor.viagem_id = v.id AND autor.user_id = c.criado_por AND autor.saiu_em IS NULL
  WHERE v.id = c.viagem_id AND (v.membros_convidam = 1 OR v.criador_id = c.criado_por))`;

const TEM_VAGA = `(SELECT count(*) FROM membro WHERE viagem_id = c.viagem_id AND saiu_em IS NULL) < ${MEMBROS_MAX}`;

/** Não venceu e ninguém entrou na viagem por ele. O convite reservado por um cadastro que não entrou é pendente. */
export const PENDENTE = `(c.expira_em > ${AGORA} AND (c.usado_em IS NULL OR NOT EXISTS (
  SELECT 1 FROM membro WHERE viagem_id = c.viagem_id AND user_id = c.usado_por)))`;

/** Serve para criar uma conta agora. */
const CRIA_CONTA = `(c.usado_em IS NULL AND c.expira_em > ${AGORA}
  AND (c.viagem_id IS NULL OR (${AUTOR_PODE} AND ${TEM_VAGA})))`;

/** Convite de viagem que a pessoa ?2 ainda pode usar: livre ou reservado por ela. */
const DISPONIVEL_PARA_MIM = `(c.expira_em > ${AGORA} AND (c.usado_em IS NULL OR c.usado_por = ?2) AND ${AUTOR_PODE})`;

/** A pessoa ?2 pode entrar agora: não participa e, se já saiu, o convite é posterior à saída. */
const POSSO_ENTRAR = `(${DISPONIVEL_PARA_MIM} AND ${TEM_VAGA} AND NOT EXISTS (SELECT 1 FROM membro
  WHERE viagem_id = c.viagem_id AND user_id = ?2 AND (saiu_em IS NULL OR saiu_em >= c.criado_em)))`;

/**
 * Apaga os convites pendentes da viagem cujo autor não pode convidar agora. Vai no mesmo batch de tudo que
 * tira esse direito; senão, links antigos voltariam a valer quando a pessoa o recuperasse.
 */
export function apagarConvitesSemDireito(db: D1Database, viagemId: string): D1PreparedStatement {
  return db
    .prepare(`DELETE FROM convite AS c WHERE c.viagem_id = ?1 AND ${PENDENTE} AND NOT ${AUTOR_PODE}`)
    .bind(viagemId);
}

// ---- Cadastro ----

/**
 * Id do convite se ele serve para criar conta agora; null se não. Só lê; não consome.
 * É aqui que o token do cliente vira o id do convite: daí em diante o servidor só usa o id.
 */
export async function idDoConviteDisponivel(db: D1Database, bruto: unknown): Promise<string | null> {
  const hash = await hashDoConvite(bruto);
  if (!hash) return null;
  const linha = await db
    .prepare(`SELECT c.id FROM convite c WHERE c.token_hash = ?1 AND ${CRIA_CONTA}`)
    .bind(hash)
    .first<{ id: string }>();
  return linha?.id ?? null;
}

/**
 * `context` do cadastro como o servidor o guarda (tabela `verification`), já sem o token:
 * `conviteId` vem da consulta pelo hash, nunca do cliente.
 */
export interface ContextoServidor {
  nome: unknown;
  conviteId: string | null;
}

export function montarContextoServidor(nome: unknown, conviteId: string | null): string {
  return JSON.stringify({ nome: typeof nome === 'string' ? nome : null, conviteId });
}

export function lerContextoServidor(bruto: unknown): ContextoServidor | null {
  if (typeof bruto !== 'string') return null;
  try {
    const valor: unknown = JSON.parse(bruto);
    if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return null;
    const objeto = valor as Record<string, unknown>;
    const conviteId = typeof objeto.conviteId === 'string' && objeto.conviteId ? objeto.conviteId : null;
    return { nome: objeto.nome, conviteId };
  } catch {
    return null;
  }
}

/**
 * Cria o usuário e consome o convite numa só transação (batch do D1).
 * - O INSERT do usuário só acontece se o convite estiver disponível.
 * - O UPDATE do convite só acontece se o usuário acabou de nascer.
 * O D1 executa um batch por vez e desfaz tudo se um comando falhar; por isso, de dois
 * cadastros simultâneos com o mesmo convite, só o primeiro cria usuário.
 * Devolve false se o convite já não estava disponível (nada foi gravado).
 */
export async function criarUsuarioComConvite(
  db: D1Database,
  conviteId: string,
  usuario: { id: string; nome: string },
): Promise<boolean> {
  const agora = Date.now();
  const [inserido, consumido] = await db.batch([
    db
      .prepare(
        `INSERT INTO "user" (id, name, email_verified, created_at, updated_at)
         SELECT ?1, ?2, 0, ?3, ?3
         WHERE EXISTS (SELECT 1 FROM convite c WHERE c.id = ?4 AND ${CRIA_CONTA})`,
      )
      .bind(usuario.id, usuario.nome, agora, conviteId),
    db
      .prepare(
        `UPDATE convite AS c SET usado_em = ?2, usado_por = ?1
         WHERE c.id = ?3 AND ${CRIA_CONTA}
           AND EXISTS (SELECT 1 FROM "user" WHERE id = ?1)`,
      )
      .bind(usuario.id, agora, conviteId),
  ]);
  const criou = inserido?.meta.changes === 1;
  const usou = consumido?.meta.changes === 1;
  if (criou && usou) return true;
  // Não deveria acontecer (as duas condições são iguais na mesma transação); por garantia,
  // não deixa usuário sem convite consumido.
  if (criou) await db.prepare('DELETE FROM "user" WHERE id = ?1').bind(usuario.id).run();
  return false;
}

/**
 * Desfaz um cadastro que falhou depois de `criarUsuarioComConvite` (C13): libera o convite e
 * apaga o usuário numa só transação. Passkey e sessões do usuário saem junto (FK em cascata).
 * O convite só é liberado se foi este usuário que o consumiu.
 */
export async function desfazerCadastro(db: D1Database, conviteId: string, userId: string): Promise<void> {
  await db.batch([
    db
      .prepare('UPDATE convite SET usado_em = NULL, usado_por = NULL WHERE id = ?1 AND usado_por = ?2')
      .bind(conviteId, userId),
    db.prepare('DELETE FROM "user" WHERE id = ?1').bind(userId),
  ]);
}

// ---- Entrar na viagem ----

interface Situacao {
  viagemId: string | null;
  viagem: string | null;
  convidadoPor: string | null;
  /** Convite do terminal que ainda cria conta. */
  doTerminal: number;
  disponivel: number;
  meu: number | null;
  ativo: number;
  /** Saiu da viagem depois que o convite foi criado. */
  barrado: number;
}

type Chave = 'id' | 'token_hash';

/** ?1 = id ou hash do token; ?2 = pessoa ('' sem sessão). */
const situacaoPor = (chave: Chave) => `SELECT c.viagem_id AS viagemId, v.nome AS viagem,
    autor.name AS convidadoPor, (c.viagem_id IS NULL AND ${CRIA_CONTA}) AS doTerminal,
    ${DISPONIVEL_PARA_MIM} AS disponivel, c.usado_por = ?2 AS meu,
    (eu.user_id IS NOT NULL AND eu.saiu_em IS NULL) AS ativo, coalesce(eu.saiu_em >= c.criado_em, 0) AS barrado
  FROM convite c LEFT JOIN viagem v ON v.id = c.viagem_id LEFT JOIN "user" autor ON autor.id = c.criado_por
  LEFT JOIN membro eu ON eu.viagem_id = c.viagem_id AND eu.user_id = ?2
  WHERE c.${chave} = ?1`;

const jaEntreiPorEle = (s: Situacao) => !!s.meu && !!s.ativo;
const valePara = (s: Situacao) => !!s.disponivel && !s.barrado;

export type Consulta =
  { deViagem: boolean } | { deViagem: true; viagem: string; convidadoPor: string; jaParticipa: boolean };

/** O que o link oferece a quem o abriu; null se não vale. Sem sessão, não revela nomes. */
export async function consultarConvite(
  db: D1Database,
  bruto: unknown,
  userId: string | null,
): Promise<Consulta | null> {
  const hash = await hashDoConvite(bruto);
  if (!hash) return null;
  const s = await db
    .prepare(situacaoPor('token_hash'))
    .bind(hash, userId ?? '')
    .first<Situacao>();
  if (!s) return null;
  if (s.doTerminal) return { deViagem: false };
  if (!jaEntreiPorEle(s) && !valePara(s)) return null;
  if (!userId) return { deViagem: true };
  return { deViagem: true, viagem: s.viagem!, convidadoPor: s.convidadoPor!, jaParticipa: !!s.ativo };
}

export type Entrada = { viagemId: string } | { erro: 'convite_invalido' | 'ja_participa' | 'viagem_cheia' };

/**
 * Entra na viagem do convite, gastando-o, num só batch. Serve para quem toca em "Participar" e para quem acabou
 * de criar a conta com o convite reservado. A leitura vem antes das escritas e só explica o resultado: quem
 * decide são as condições dos dois comandos.
 */
async function entrarPor(db: D1Database, chave: Chave, valor: string, userId: string): Promise<Entrada> {
  const [leitura, , entrou] = await db.batch([
    db.prepare(situacaoPor(chave)).bind(valor, userId),
    db
      .prepare(
        `UPDATE convite AS c SET usado_em = coalesce(c.usado_em, ${AGORA}), usado_por = ?2
         WHERE c.${chave} = ?1 AND ${POSSO_ENTRAR}`,
      )
      .bind(valor, userId),
    // Gastar o convite não muda a condição: agora ele é "reservado por mim".
    db
      .prepare(
        `INSERT INTO membro (viagem_id, user_id, entrou_em)
         SELECT c.viagem_id, ?2, ${AGORA} FROM convite c WHERE c.${chave} = ?1 AND c.usado_por = ?2 AND ${POSSO_ENTRAR}
         ON CONFLICT (viagem_id, user_id) DO UPDATE SET entrou_em = excluded.entrou_em, saiu_em = NULL`,
      )
      .bind(valor, userId),
  ]);
  const s = leitura?.results[0] as Situacao | undefined;
  if (!s?.viagemId) return { erro: 'convite_invalido' };
  if (entrou?.meta.changes || jaEntreiPorEle(s)) return { viagemId: s.viagemId };
  if (!valePara(s)) return { erro: 'convite_invalido' };
  return { erro: s.ativo ? 'ja_participa' : 'viagem_cheia' };
}

/** Para quem acabou de criar a conta com o convite reservado. */
export const entrarNaViagem = (db: D1Database, conviteId: string, userId: string) =>
  entrarPor(db, 'id', conviteId, userId);

export async function aceitarConvite(db: D1Database, bruto: unknown, userId: string): Promise<Entrada> {
  const hash = await hashDoConvite(bruto);
  return hash ? entrarPor(db, 'token_hash', hash, userId) : { erro: 'convite_invalido' };
}
