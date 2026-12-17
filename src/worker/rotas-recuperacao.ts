// Rotas /api/recuperacao (F15). O limite por IP é aplicado em index.ts.
import { Hono } from 'hono';
import { formatarCodigo } from '../shared/recuperacao';
import type { Auth } from './auth';
import { consultarCodigo, criarCodigo, criarCookie, situacaoDaConta } from './recuperacao';

/** Gerar um código exige uma sessão que nasceu há no máximo este tempo. */
const SESSAO_RECENTE_MS = 5 * 60 * 1000;
const CORPO_MAX = 1000;

async function lerCorpo(req: Request): Promise<Record<string, unknown> | null> {
  if (Number(req.headers.get('content-length')) > CORPO_MAX) return null;
  const texto = await req.text();
  if (texto.length > CORPO_MAX) return null;
  try {
    const valor: unknown = JSON.parse(texto);
    return typeof valor === 'object' && valor !== null ? (valor as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function criarRotasRecuperacao(obterAuth: () => Auth) {
  const rotas = new Hono<{ Bindings: Env }>();

  // Sem renovar: quem renova a sessão é /api/me.
  const lerSessao = (req: Request) =>
    obterAuth().api.getSession({ headers: req.headers, query: { disableRefresh: true, disableCookieCache: true } });

  rotas.post('*', async (c, next) => {
    if (c.req.header('origin') !== c.env.ORIGIN) return c.json({ erro: 'origem_invalida' }, 403);
    await next();
  });

  rotas.get('/', async (c) => {
    const sessao = await lerSessao(c.req.raw);
    if (!sessao) return c.json({ erro: 'sem_sessao' }, 401);
    return c.json(await situacaoDaConta(c.env.DB, sessao.user.id));
  });

  rotas.post('/codigo', async (c) => {
    const sessao = await lerSessao(c.req.raw);
    if (!sessao) return c.json({ erro: 'sem_sessao' }, 401);
    const usuarioId = (await lerCorpo(c.req.raw))?.usuarioId;
    if (typeof usuarioId !== 'string' || !usuarioId) return c.json({ erro: 'corpo_invalido' }, 400);
    if (usuarioId !== sessao.user.id) return c.json({ erro: 'outra_conta' }, 409);
    if (Date.now() - new Date(sessao.session.createdAt).getTime() > SESSAO_RECENTE_MS) {
      return c.json({ erro: 'confirme_passkey' }, 403);
    }
    const codigo = await criarCodigo(c.env.DB, { id: sessao.session.id, userId: sessao.user.id });
    if (!codigo) return c.json({ erro: 'sem_sessao' }, 401);
    return c.json({ codigo: formatarCodigo(codigo) }, 201);
  });

  rotas.post('/consultar', async (c) => {
    const codigo = (await lerCorpo(c.req.raw))?.codigo;
    if (typeof codigo !== 'string') return c.json({ erro: 'corpo_invalido' }, 400);
    if (await lerSessao(c.req.raw)) return c.json({ erro: 'ja_conectado' }, 403);
    const achado = await consultarCodigo(c.env.DB, codigo);
    if (!achado) return c.json({ erro: 'codigo_invalido' }, 404);
    c.header('set-cookie', await criarCookie(achado.id, c.env.BETTER_AUTH_SECRET, c.env.ORIGIN), { append: true });
    return c.json({ nome: achado.nome });
  });

  return rotas;
}
