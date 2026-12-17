// Parte comum das rotas do app: sessão, origem, cache e corpo do pedido.
import type { MiddlewareHandler } from 'hono';
import type { Auth } from './auth';

export interface ComSessao {
  Bindings: Env;
  Variables: { userId: string };
}

/** Sem renovar: quem renova a sessão é GET /api/me. */
export function lerSessao(auth: Auth, req: Request) {
  return auth.api.getSession({ headers: req.headers, query: { disableRefresh: true, disableCookieCache: true } });
}

export function exigirSessao(obterAuth: () => Auth): MiddlewareHandler<ComSessao> {
  return async (c, next) => {
    const sessao = await lerSessao(obterAuth(), c.req.raw);
    if (!sessao) return c.json({ erro: 'sem_sessao' }, 401);
    c.set('userId', sessao.user.id);
    await next();
  };
}

/** Escrita só a partir do próprio app. */
export const exigirOrigem: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const leitura = c.req.method === 'GET' || c.req.method === 'HEAD';
  if (!leitura && c.req.header('origin') !== c.env.ORIGIN) return c.json({ erro: 'origem_invalida' }, 403);
  await next();
};

/** Nenhuma resposta fica em cache, nem as de erro. */
export const semCache: MiddlewareHandler = async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
};

/** Corpo JSON, se for um objeto e couber no limite (em caracteres); null se não. */
export async function lerCorpo(req: Request, max = 1000): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get('content-length')) > max) return null;
  const texto = await req.text();
  if (texto.length > max) return null;
  try {
    const valor: unknown = JSON.parse(texto);
    return typeof valor === 'object' && valor !== null && !Array.isArray(valor)
      ? (valor as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Folga para um nome longo demais ainda receber o erro do nome, e não o do corpo. */
const CORPO_COM_NOME_MAX = 10_000;

/** Corpo só com os campos dados; null se vier outro campo. */
export async function lerCampos<Campo extends string>(
  req: Request,
  campos: readonly Campo[],
): Promise<Partial<Record<Campo, unknown>> | null> {
  const corpo = await lerCorpo(req, CORPO_COM_NOME_MAX);
  if (!corpo || !Object.keys(corpo).every((c) => (campos as readonly string[]).includes(c))) return null;
  return corpo as Partial<Record<Campo, unknown>>;
}

/** Texto do único campo esperado no corpo, talvez vazio; null se o corpo não for só isso. */
export async function lerTexto(req: Request, campo: string): Promise<string | null> {
  const valor = (await lerCampos(req, [campo]))?.[campo];
  return typeof valor === 'string' ? valor : null;
}
