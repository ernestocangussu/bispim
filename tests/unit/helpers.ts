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
  await env.DB.prepare('INSERT INTO "user" (id, name, email_verified, created_at, updated_at) VALUES (?, ?, 0, ?, ?)')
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
  await env.DB.prepare('INSERT INTO "user" (id, name, email_verified, created_at, updated_at) VALUES (?, ?, 0, ?, ?)')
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

/** IP próprio por requisição (CF-Connecting-IP), para não esbarrar no limite de tentativas. */
export function ip(): string {
  const b = crypto.getRandomValues(new Uint8Array(3));
  return `10.${b[0]}.${b[1]}.${b[2]! || 1}`;
}

/** Conteúdo inteiro das tabelas do app, para provar que nada mudou. */
export async function retrato(): Promise<Record<string, unknown[]>> {
  const r: Record<string, unknown[]> = {};
  for (const t of ['user', 'session', 'account', 'verification', 'passkey', 'convite', 'recuperacao'])
    r[t] = (await env.DB.prepare(`SELECT * FROM "${t}" ORDER BY id`).all()).results;
  r.viagem = (await env.DB.prepare('SELECT * FROM viagem ORDER BY id').all()).results;
  r.membro = (await env.DB.prepare('SELECT * FROM membro ORDER BY viagem_id, user_id').all()).results;
  return r;
}

export const base64url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

/**
 * Convite válido. A spec não fixa a codificação do hash SHA-256: grava uma linha para cada codificação
 * (hex, base64, base64url); só a que o app usa é encontrada.
 */
export async function criarConvite(): Promise<string> {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  const hex = [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
  const agora = Date.now();
  for (const hash of [hex, btoa(String.fromCharCode(...h)), base64url(h)])
    await env.DB.prepare('INSERT INTO convite (id, token_hash, criado_em, expira_em) VALUES (?, ?, ?, ?)')
      .bind(crypto.randomUUID(), hash, agora, agora + 7 * DIA_MS)
      .run();
  return token;
}

export const consulta = (nome: string, convite: string) =>
  `?${new URLSearchParams({ context: JSON.stringify({ nome, convite }) })}`;
