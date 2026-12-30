// Parte comum das rotas do app: sessão, origem, cache e corpo do pedido.
import type { Context, MiddlewareHandler } from 'hono';
import type { Auth } from './auth';
import { lerSessao } from './sessao';

export interface ComSessao {
  Bindings: Env;
  Variables: { userId: string };
}

/**
 * Sessão (401) e conta esperada (P64, 409): o cabeçalho `X-Conta` traz a conta que a tela mostra. Ausente, com mais
 * de um valor (chegam juntos, separados por vírgula) ou diferente da conta da sessão: 409, antes de ler o corpo,
 * conferir permissão ou ler qualquer dado. Comparação exata. Toda rota que usa este middleware confere a conta.
 */
export function exigirSessao(obterAuth: () => Auth): MiddlewareHandler<ComSessao> {
  return async (c, next) => {
    const sessao = await lerSessao(obterAuth(), c.env, c.req.raw);
    if (!sessao) return c.json({ erro: 'sem_sessao' }, 401);
    if (c.req.raw.headers.get('x-conta') !== sessao.userId) return c.json({ erro: 'conta_mudou' }, 409);
    c.set('userId', sessao.userId);
    await next();
  };
}

/** Escrita só a partir do próprio app. */
export const exigirOrigem: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const leitura = c.req.method === 'GET' || c.req.method === 'HEAD';
  if (!leitura && c.req.header('origin') !== c.env.ORIGIN) return c.json({ erro: 'origem_invalida' }, 403);
  await next();
};

/** Nenhuma resposta fica em cache, nem as de erro. Uma rota pode pôr um valor próprio, desde que tenha no-store. */
export const semCache: MiddlewareHandler = async (c, next) => {
  await next();
  if (!/\bno-store\b/.test(c.res.headers.get('cache-control') ?? '')) c.header('cache-control', 'no-store');
};

/** Roda a tarefa depois da resposta. Sem contexto de execução (chamada direta ao app), roda sem esperar. */
export function depois(c: Context<ComSessao>, tarefa: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(tarefa);
  } catch {
    void tarefa;
  }
}

/** Corpo JSON, se for um objeto e couber no limite (em caracteres); null se não. */
export async function lerCorpo(req: Request, max = 1000): Promise<Record<string, unknown> | null> {
  const texto = await lerTextoDoCorpo(req, max);
  return texto === null ? null : lerObjeto(texto);
}

/** O corpo como veio; null se passa do limite. */
async function lerTextoDoCorpo(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get('content-length')) > max) return null;
  const texto = await req.text();
  return texto.length > max ? null : texto;
}

function lerObjeto(texto: string): Record<string, unknown> | null {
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
  max = CORPO_COM_NOME_MAX,
): Promise<Partial<Record<Campo, unknown>> | null> {
  return soCampos(await lerCorpo(req, max), campos);
}

/** Como `lerCampos`, para o pedido que pode vir sem corpo: aí, undefined. */
export async function lerCamposSeHouver<Campo extends string>(
  req: Request,
  campos: readonly Campo[],
  max = CORPO_COM_NOME_MAX,
): Promise<Partial<Record<Campo, unknown>> | null | undefined> {
  const texto = await lerTextoDoCorpo(req, max);
  if (texto === '') return undefined;
  return soCampos(texto === null ? null : lerObjeto(texto), campos);
}

function soCampos<Campo extends string>(corpo: Record<string, unknown> | null, campos: readonly Campo[]) {
  if (!corpo || !Object.keys(corpo).every((c) => (campos as readonly string[]).includes(c))) return null;
  return corpo as Partial<Record<Campo, unknown>>;
}

const ID_MAX = 64;
export const idAceito = (id: unknown): id is string => typeof id === 'string' && id !== '' && id.length <= ID_MAX;

/** Id criado no aparelho. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const ehUuid = (id: unknown): id is string => typeof id === 'string' && UUID.test(id);

/** Texto do único campo esperado no corpo, talvez vazio; null se o corpo não for só isso. */
export async function lerTexto(req: Request, campo: string): Promise<string | null> {
  const valor = (await lerCampos(req, [campo]))?.[campo];
  return typeof valor === 'string' ? valor : null;
}
