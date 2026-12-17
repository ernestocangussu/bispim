// Nome das pessoas (F14): cada uma troca o próprio; o dono do app (DONO_ID) vê e troca o de todas.
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { validarNome } from '../shared/nome';
import type { Auth } from './auth';
import { exigirOrigem, exigirSessao, lerCampos, semCache, type ComSessao } from './pedido';

/** Para quem não é o dono, as rotas dele não existem. Sem DONO_ID, ninguém é. */
const exigirDono: MiddlewareHandler<ComSessao> = async (c, next) => {
  if (!c.env.DONO_ID || c.env.DONO_ID !== c.get('userId')) return c.json({ erro: 'nao_encontrado' }, 404);
  await next();
};

async function trocarNome(c: Context<ComSessao>, id: string) {
  const corpo = await lerCampos(c.req.raw, ['nome']);
  if (!corpo) return c.json({ erro: 'corpo_invalido' }, 400);
  const resultado = validarNome(corpo.nome);
  if (!resultado.ok) return c.json({ erro: 'nome_invalido', mensagem: resultado.erro }, 400);
  const pessoa = await c.env.DB.prepare('UPDATE "user" SET name = ?2 WHERE id = ?1 RETURNING id, name AS nome')
    .bind(id, resultado.nome)
    .first<{ id: string; nome: string }>();
  return pessoa ? c.json(pessoa) : c.json({ erro: 'nao_encontrado' }, 404);
}

export function criarRotasPessoas(obterAuth: () => Auth) {
  const rotas = new Hono<ComSessao>();
  const protecao = [semCache, exigirOrigem, exigirSessao(obterAuth)] as const;

  rotas.patch('/me', ...protecao, (c) => trocarNome(c, c.get('userId')));

  rotas.get('/pessoas', ...protecao, exigirDono, async (c) => {
    const { results } = await c.env.DB.prepare('SELECT id, name AS nome FROM "user" ORDER BY id').all();
    return c.json(results);
  });

  rotas.patch('/pessoas/:id', ...protecao, exigirDono, (c) => trocarNome(c, c.req.param('id')!));

  return rotas;
}
