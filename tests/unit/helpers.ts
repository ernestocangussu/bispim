import { env, SELF } from 'cloudflare:test';
import { serializeSignedCookie } from 'better-call';
import { inject } from 'vitest';

export const ORIGEM = inject('ORIGEM');
export const EM_PRODUCAO = ORIGEM.startsWith('https://');
export const DIA_MS = 24 * 60 * 60 * 1000;

export function url(caminho: string): string {
  return new URL(caminho, ORIGEM).toString();
}

export async function get(caminho: string, cookie?: string): Promise<Response> {
  return SELF.fetch(url(caminho), {
    headers: { Origin: ORIGEM, ...(cookie ? { Cookie: cookie } : {}) },
  });
}

/** Lista os Set-Cookie de uma resposta. */
export function setCookies(res: Response): string[] {
  return res.headers.getSetCookie();
}

export interface CookieLido {
  nome: string;
  valor: string;
  atributos: Map<string, string | true>;
}

export function lerCookie(linha: string): CookieLido {
  const [par, ...resto] = linha.split(';');
  const i = par!.indexOf('=');
  const atributos = new Map<string, string | true>();
  for (const a of resto) {
    const j = a.indexOf('=');
    if (j === -1) atributos.set(a.trim().toLowerCase(), true);
    else atributos.set(a.slice(0, j).trim().toLowerCase(), a.slice(j + 1).trim());
  }
  return { nome: par!.slice(0, i).trim(), valor: par!.slice(i + 1).trim(), atributos };
}

export async function contarUsuarios(): Promise<number> {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first<{ n: number }>();
  return r!.n;
}

/**
 * Cria usuário e sessão direto no D1 e devolve o cabeçalho Cookie assinado.
 * Os testes de API não fazem a cerimônia WebAuthn; por isso a sessão é forjada.
 * Depende do formato padrão do Better Auth: cookie "better-auth.session_token"
 * (com prefixo "__Secure-" em https), valor "token.assinatura" (HMAC do segredo).
 * A unidade dos timestamps (s ou ms) é descoberta em tempo de execução.
 */
export async function criarSessaoForjada(opcoes: {
  nome: string;
  expiraEmMs: number;
  atualizadaEmMs: number;
}): Promise<{ cookie: string; userId: string; sessionId: string; unidade: 'ms' | 's' }> {
  const unidade = await descobrirUnidade();
  const ts = (ms: number) => (unidade === 'ms' ? ms : Math.floor(ms / 1000));
  const userId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const token = crypto.randomUUID().replaceAll('-', '');
  const agora = Date.now();
  await env.DB.prepare(
    'INSERT INTO "user" (id, name, email_verified, created_at, updated_at) VALUES (?, ?, 0, ?, ?)',
  )
    .bind(userId, opcoes.nome, ts(agora), ts(agora))
    .run();
  await env.DB.prepare(
    'INSERT INTO "session" (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(sessionId, ts(opcoes.expiraEmMs), token, ts(opcoes.atualizadaEmMs), ts(opcoes.atualizadaEmMs), userId)
    .run();
  return { cookie: await cookieDeSessao(token), userId, sessionId, unidade };
}

async function cookieDeSessao(token: string): Promise<string> {
  const assinado = await serializeSignedCookie('x', token, env.BETTER_AUTH_SECRET);
  const valor = assinado.slice(2).split(';')[0]!;
  // Envia os dois nomes: o servidor usa o que corresponde ao ambiente.
  return `better-auth.session_token=${valor}; __Secure-better-auth.session_token=${valor}`;
}

let unidadeCache: 'ms' | 's' | undefined;

/** Sessão com expires_at em segundos: se for lida como ms, já expirou (1970). */
async function descobrirUnidade(): Promise<'ms' | 's'> {
  if (unidadeCache) return unidadeCache;
  const userId = crypto.randomUUID();
  const token = crypto.randomUUID().replaceAll('-', '');
  const agoraS = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    'INSERT INTO "user" (id, name, email_verified, created_at, updated_at) VALUES (?, ?, 0, ?, ?)',
  )
    .bind(userId, 'Sonda', agoraS, agoraS)
    .run();
  await env.DB.prepare(
    'INSERT INTO "session" (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(crypto.randomUUID(), agoraS + 30 * 86400, token, agoraS, agoraS, userId)
    .run();
  const res = await get('/api/me', await cookieDeSessao(token));
  await res.body?.cancel();
  await env.DB.prepare('DELETE FROM "session" WHERE user_id = ?').bind(userId).run();
  await env.DB.prepare('DELETE FROM "user" WHERE id = ?').bind(userId).run();
  unidadeCache = res.status === 200 ? 's' : 'ms';
  return unidadeCache;
}
