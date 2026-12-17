// Leitura da sessão nas rotas do app: uma consulta, em vez das duas do Better Auth, que gastam mais CPU do que a
// rota em si. Só confere. Quem cria, renova e encerra sessões é o Better Auth, e quem renova é GET /api/me.
// O cookie é lido e conferido pelas funções que o próprio Better Auth usa; a versão do better-call tem de ser a
// mesma do @better-auth/core.
import { parseCookies, verifySignedCookieValue } from 'better-call';
import type { Auth } from './auth';

export interface Sessao {
  id: string;
  userId: string;
  /** Quando a sessão nasceu, em ms. */
  criadaEm: number;
}

/** Sessão de quem fez o pedido; null sem cookie válido, ou se ela saiu ou venceu. */
export async function lerSessao(auth: Auth, env: Env, req: Request): Promise<Sessao | null> {
  const cabecalho = req.headers.get('cookie');
  if (!cabecalho) return null;
  const { authCookies, secret } = await auth.$context;
  const valor = parseCookies(cabecalho).get(authCookies.sessionToken.name);
  const assinado = valor ? await verifySignedCookieValue(valor, secret) : null;
  if (!assinado) return null;
  return env.DB.prepare(
    'SELECT id, user_id AS userId, created_at AS criadaEm FROM "session" WHERE token = ?1 AND expires_at >= ?2',
  )
    .bind(assinado.value, Date.now())
    .first<Sessao>();
}
