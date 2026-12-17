// Recuperação de conta (F15): código da pessoa e link do dono. O banco guarda só o hash SHA-256.
import { parseSigned, serialize, serializeSigned } from 'hono/utils/cookie';
import { gerarCodigo, normalizarCodigo } from '../shared/recuperacao';
import { hashToken } from './convite';

// ---- Cookie bispim_recuperacao ----

const COOKIE = 'bispim_recuperacao';
const COOKIE_VALIDADE_MS = 10 * 60 * 1000;

// Só as opções de cadastro leem o cookie; dali em diante vale o contexto que o servidor guardou.
const opcoesDoCookie = (origem: string) => ({
  path: '/api/auth/passkey/generate-register-options',
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: origem.startsWith('https://'),
});

/** Set-Cookie com o id da linha e o vencimento, os dois dentro do valor assinado. */
export function criarCookie(recuperacaoId: string, segredo: string, origem: string): Promise<string> {
  const valor = `${recuperacaoId}.${Date.now() + COOKIE_VALIDADE_MS}`;
  return serializeSigned(COOKIE, valor, segredo, { ...opcoesDoCookie(origem), maxAge: COOKIE_VALIDADE_MS / 1000 });
}

export function apagarCookie(origem: string): string {
  return serialize(COOKIE, '', { ...opcoesDoCookie(origem), maxAge: 0 });
}

/** Id da linha de `recuperacao` guardado no cookie; null se ausente, adulterado ou vencido. */
export async function lerCookie(cabecalho: string | null | undefined, segredo: string): Promise<string | null> {
  if (!cabecalho) return null;
  const valor = (await parseSigned(cabecalho, segredo, COOKIE))[COOKIE];
  if (!valor) return null;
  const [id, expiraEm, ...resto] = valor.split('.');
  return id && resto.length === 0 && Number(expiraEm) > Date.now() ? id : null;
}

// ---- Contexto guardado em `verification` ----

/** O cliente pediu uma recuperação? Só o sinal conta: qualquer outro campo é ignorado. */
export function pedeRecuperacao(bruto: unknown): boolean {
  return lerObjeto(bruto)?.recuperacao === true;
}

/** `context` como o servidor o guarda. O id vem do cookie assinado, nunca do cliente. */
export function montarContextoRecuperacao(recuperacaoId: string): string {
  return JSON.stringify({ tipo: 'recuperacao', recuperacaoId });
}

/** Id da linha se o contexto guardado for de recuperação; null se for de convite. */
export function lerContextoRecuperacao(bruto: unknown): string | null {
  const contexto = lerObjeto(bruto);
  return contexto?.tipo === 'recuperacao' && typeof contexto.recuperacaoId === 'string' ? contexto.recuperacaoId : null;
}

function lerObjeto(bruto: unknown): Record<string, unknown> | null {
  if (typeof bruto !== 'string') return null;
  try {
    const valor: unknown = JSON.parse(bruto);
    return typeof valor === 'object' && valor !== null ? (valor as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// ---- Banco ----

/**
 * Gera o código da pessoa; o anterior deixa de valer. Devolve null se a sessão não existe mais: sem essa
 * condição, uma sessão encerrada agora por uma recuperação ainda conseguiria criar um código.
 */
export async function criarCodigo(db: D1Database, sessao: { id: string; userId: string }): Promise<string | null> {
  const codigo = gerarCodigo();
  const { meta } = await db
    .prepare(
      `INSERT INTO recuperacao (user_id, tipo, id, codigo_hash, criado_em, expira_em)
       SELECT user_id, 'codigo', ?1, ?2, ?3, NULL FROM "session" WHERE id = ?4 AND user_id = ?5
       ON CONFLICT (user_id, tipo) DO UPDATE SET
         id = excluded.id, codigo_hash = excluded.codigo_hash, criado_em = excluded.criado_em, expira_em = NULL`,
    )
    .bind(crypto.randomUUID(), await hashToken(codigo), Date.now(), sessao.id, sessao.userId)
    .run();
  return meta.changes > 0 ? codigo : null;
}

export async function situacaoDaConta(db: D1Database, userId: string) {
  const linha = await db
    .prepare(
      `SELECT u.recuperada_em, r.criado_em FROM "user" u
       LEFT JOIN recuperacao r ON r.user_id = u.id AND r.tipo = 'codigo'
       WHERE u.id = ?1`,
    )
    .bind(userId)
    .first<{ recuperada_em: number | null; criado_em: number | null }>();
  const criadoEm = linha?.criado_em ?? null;
  return { temCodigo: criadoEm !== null, criadoEm, recuperadaEm: linha?.recuperada_em ?? null };
}

/** Linha e nome da conta, se o código existe e não venceu. Só lê. */
export async function consultarCodigo(db: D1Database, bruto: string): Promise<{ id: string; nome: string } | null> {
  const codigo = normalizarCodigo(bruto);
  if (!codigo) return null;
  return db
    .prepare(
      `SELECT r.id, u.name AS nome FROM recuperacao r JOIN "user" u ON u.id = r.user_id
       WHERE r.codigo_hash = ?1 AND (r.expira_em IS NULL OR r.expira_em > ?2)`,
    )
    .bind(await hashToken(codigo), Date.now())
    .first();
}

/** Conta que a linha recupera, se ela existe e não venceu. Só lê. */
export async function contaARecuperar(
  db: D1Database,
  recuperacaoId: string,
): Promise<{ userId: string; nome: string } | null> {
  return db
    .prepare(
      `SELECT u.id AS userId, u.name AS nome FROM recuperacao r JOIN "user" u ON u.id = r.user_id
       WHERE r.id = ?1 AND (r.expira_em IS NULL OR r.expira_em > ?2)`,
    )
    .bind(recuperacaoId, Date.now())
    .first();
}

/** Folga para uma recuperação em andamento terminar. Na prática leva menos de um segundo. */
const IDADE_DA_SOBRA_MS = 10 * 1000;

/**
 * Apaga passkeys que sobraram de recuperações não concluídas: os que têm um mais antigo na conta. Eles não
 * dão acesso (sessaoDoLoginVale), mas o aparelho que guarda um deles se recusaria a criar o passkey novo.
 */
export async function apagarSobras(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare(
      `DELETE FROM passkey WHERE user_id = ?1 AND created_at < ?2
         AND EXISTS (SELECT 1 FROM passkey antigo WHERE antigo.user_id = ?1 AND antigo.rowid < passkey.rowid)`,
    )
    .bind(userId, Date.now() - IDADE_DA_SOBRA_MS)
    .run();
}

export async function donoDoPasskey(db: D1Database, credentialId: string): Promise<string | null> {
  return db.prepare('SELECT user_id FROM passkey WHERE credential_id = ?1').bind(credentialId).first('user_id');
}

export async function passkeyExiste(db: D1Database, credentialId: string): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 FROM passkey WHERE credential_id = ?1').bind(credentialId).first());
}

/**
 * Confere a sessão recém-criada por um login. Ela sai em dois casos:
 * - o passkey usado já não existe: uma recuperação simultânea o apagou;
 * - o passkey usado é de uma recuperação que não valeu (em andamento, ou sobra de um desfazer que falhou).
 *   Sinal: a conta tem um passkey mais antigo, porque concluir apaga os outros. Hoje nada mais cria um
 *   segundo passkey; se o app passar a permitir, trocar por uma marca.
 * Devolve false se a sessão não vale mais, tenha sido apagada aqui ou pela própria recuperação.
 */
export async function sessaoDoLoginVale(db: D1Database, token: string, credentialId: string): Promise<boolean> {
  const [, sessao] = await db.batch([
    db
      .prepare(
        `DELETE FROM "session" WHERE token = ?1
           AND (NOT EXISTS (SELECT 1 FROM passkey WHERE credential_id = ?2 AND user_id = "session".user_id)
             OR EXISTS (SELECT 1 FROM passkey novo JOIN passkey antigo
               ON antigo.user_id = novo.user_id AND antigo.rowid < novo.rowid
               WHERE novo.credential_id = ?2))`,
      )
      .bind(token, credentialId),
    db.prepare('SELECT 1 FROM "session" WHERE token = ?1').bind(token),
  ]);
  return sessao?.results.length === 1;
}

/** Recuperação em que o passkey novo já foi conferido e o plugin está gravando. */
export interface RecuperacaoEmAndamento {
  recuperacaoId: string;
  userId: string;
  /** Passkey novo. */
  credentialId: string;
}

/**
 * Momento em que a recuperação vale: um só batch, desfeito inteiro se um comando falhar. Todos os comandos
 * têm a mesma condição: a linha do código existe e não venceu, e o passkey novo está gravado. A linha sai
 * por último; de duas recuperações simultâneas, a segunda já não a encontra. Devolve false se nada mudou.
 */
export async function concluirRecuperacao(
  db: D1Database,
  { recuperacaoId, userId, credentialId }: RecuperacaoEmAndamento,
  tokenNovo: string,
): Promise<boolean> {
  const condicao = `EXISTS (SELECT 1 FROM recuperacao WHERE id = ?1 AND user_id = ?2 AND (expira_em IS NULL OR expira_em > ?3))
    AND EXISTS (SELECT 1 FROM passkey WHERE credential_id = ?4 AND user_id = ?2)`;
  const comuns = [recuperacaoId, userId, Date.now(), credentialId];
  const resultados = await db.batch([
    db.prepare(`DELETE FROM passkey WHERE user_id = ?2 AND credential_id <> ?4 AND ${condicao}`).bind(...comuns),
    db.prepare(`DELETE FROM "session" WHERE user_id = ?2 AND token <> ?5 AND ${condicao}`).bind(...comuns, tokenNovo),
    db.prepare(`UPDATE "user" SET recuperada_em = ?3 WHERE id = ?2 AND ${condicao}`).bind(...comuns),
    db.prepare(`DELETE FROM recuperacao WHERE user_id = ?2 AND ${condicao}`).bind(...comuns),
  ]);
  return (resultados.at(-1)?.meta.changes ?? 0) > 0;
}

/**
 * Apaga o passkey e a sessão que o plugin gravou numa recuperação que não valeu.
 * Se o batch foi gravado e só a resposta dele se perdeu, a linha do código já não existe e o passkey novo é
 * o mais antigo da conta: apagá-lo trancaria a pessoa para fora. Nesse caso nada é apagado e devolve false.
 * Um passkey mais novo não conta: é de outra recuperação simultânea, que perdeu.
 */
export async function desfazerRecuperacao(
  db: D1Database,
  { recuperacaoId, userId, credentialId }: RecuperacaoEmAndamento,
  tokenNovo: string | undefined,
): Promise<boolean> {
  const [, , sobra] = await db.batch([
    db
      .prepare(
        `DELETE FROM passkey WHERE credential_id = ?1 AND user_id = ?2
           AND (EXISTS (SELECT 1 FROM recuperacao WHERE id = ?3)
             OR EXISTS (SELECT 1 FROM passkey antigo WHERE antigo.user_id = ?2 AND antigo.rowid < passkey.rowid))`,
      )
      .bind(credentialId, userId, recuperacaoId),
    db
      .prepare(
        `DELETE FROM "session" WHERE token = ?1 AND user_id = ?2
           AND NOT EXISTS (SELECT 1 FROM passkey WHERE credential_id = ?3)`,
      )
      .bind(tokenNovo ?? '', userId, credentialId),
    db.prepare('SELECT 1 FROM passkey WHERE credential_id = ?1').bind(credentialId),
  ]);
  return sobra?.results.length === 0;
}
