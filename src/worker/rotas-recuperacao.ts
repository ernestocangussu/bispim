// Rotas /api/recuperacao (F15). O limite por IP é aplicado em index.ts.
import { Hono } from 'hono';
import { formatarCodigo } from '../shared/recuperacao';
import type { Auth } from './auth';
import { exigirOrigem, lerCorpo } from './pedido';
import { consultarCodigo, criarCodigo, criarCookie, situacaoDaConta } from './recuperacao';
import { lerSessao } from './sessao';

/** Gerar um código exige uma sessão que nasceu há no máximo este tempo. */
const SESSAO_RECENTE_MS = 5 * 60 * 1000;

export function criarRotasRecuperacao(obterAuth: () => Auth) {
  const rotas = new Hono<{ Bindings: Env }>();

  rotas.use('*', exigirOrigem);

  rotas.get('/', async (c) => {
    const sessao = await lerSessao(obterAuth(), c.env, c.req.raw);
    if (!sessao) return c.json({ erro: 'sem_sessao' }, 401);
    return c.json(await situacaoDaConta(c.env.DB, sessao.userId));
  });

  rotas.post('/codigo', async (c) => {
    const sessao = await lerSessao(obterAuth(), c.env, c.req.raw);
    if (!sessao) return c.json({ erro: 'sem_sessao' }, 401);
    const usuarioId = (await lerCorpo(c.req.raw))?.usuarioId;
    if (typeof usuarioId !== 'string' || !usuarioId) return c.json({ erro: 'corpo_invalido' }, 400);
    if (usuarioId !== sessao.userId) return c.json({ erro: 'outra_conta' }, 409);
    if (Date.now() - sessao.criadaEm > SESSAO_RECENTE_MS) {
      return c.json({ erro: 'confirme_passkey' }, 403);
    }
    const codigo = await criarCodigo(c.env.DB, sessao);
    if (!codigo) return c.json({ erro: 'sem_sessao' }, 401);
    return c.json({ codigo: formatarCodigo(codigo) }, 201);
  });

  rotas.post('/consultar', async (c) => {
    const codigo = (await lerCorpo(c.req.raw))?.codigo;
    if (typeof codigo !== 'string') return c.json({ erro: 'corpo_invalido' }, 400);
    if (await lerSessao(obterAuth(), c.env, c.req.raw)) return c.json({ erro: 'ja_conectado' }, 403);
    const achado = await consultarCodigo(c.env.DB, codigo);
    if (!achado) return c.json({ erro: 'codigo_invalido' }, 404);
    c.header('set-cookie', await criarCookie(achado.id, c.env.BETTER_AUTH_SECRET, c.env.ORIGIN), { append: true });
    return c.json({ nome: achado.nome });
  });

  return rotas;
}
