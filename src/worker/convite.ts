// Convite (F02): o banco guarda só o hash SHA-256 do token.
import { normalizarToken } from '../shared/convite';

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Hash do token se o formato for válido; null se não for um token possível. */
export async function hashDoConvite(bruto: unknown): Promise<string | null> {
  const token = normalizarToken(bruto);
  return token ? hashToken(token) : null;
}

/**
 * Id do convite se ele existe, não foi usado e não expirou; null se não. Só lê; não consome.
 * É aqui que o token do cliente vira o id do convite: daí em diante o servidor só usa o id.
 */
export async function idDoConviteDisponivel(db: D1Database, bruto: unknown): Promise<string | null> {
  const hash = await hashDoConvite(bruto);
  if (!hash) return null;
  const linha = await db
    .prepare('SELECT id FROM convite WHERE token_hash = ?1 AND usado_em IS NULL AND expira_em > ?2')
    .bind(hash, Date.now())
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
         WHERE EXISTS (SELECT 1 FROM convite WHERE id = ?4 AND usado_em IS NULL AND expira_em > ?3)`,
      )
      .bind(usuario.id, usuario.nome, agora, conviteId),
    db
      .prepare(
        `UPDATE convite SET usado_em = ?2, usado_por = ?1
         WHERE id = ?3 AND usado_em IS NULL AND expira_em > ?2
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
