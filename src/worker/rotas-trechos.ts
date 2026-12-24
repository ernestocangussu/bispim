// Rotas /api/viagens/:id/trechos (F12, PR 3b). Registradas no roteador das viagens, que já aplica semCache, exigirOrigem e
// exigirSessao (com o X-Conta), nesta ordem.
import type { Context, Hono } from 'hono';
import { depois, idAceito, lerCampos, type ComSessao } from './pedido';
import { lerPontas, lerTrechos, tempoDoTrecho } from './trechos';

type C = Context<ComSessao>;

const naoEncontrado = (c: C) => c.json({ erro: 'nao_encontrado' }, 404);

/** null: corpo_invalido. */
async function lerIds(req: Request): Promise<{ de: string; para: string } | null> {
  const corpo = await lerCampos(req, ['de', 'para']);
  return corpo && idAceito(corpo.de) && idAceito(corpo.para) ? { de: corpo.de, para: corpo.para } : null;
}

export function registrarRotasTrechos(rotas: Hono<ComSessao>) {
  const ids = (c: C) => [c.req.param('id')!, c.get('userId')] as const;

  rotas.get('/:id/trechos', async (c) => {
    const trechos = await lerTrechos(c.env.DB, ...ids(c));
    return trechos ? c.json(trechos) : naoEncontrado(c);
  });

  rotas.post('/:id/trechos', async (c) => {
    const corpo = await lerIds(c.req.raw);
    // Quem não é da viagem recebe 404 com qualquer corpo.
    const pontas = await lerPontas(c.env.DB, ...ids(c), corpo ?? { de: '', para: '' });
    if (!pontas) return naoEncontrado(c);
    if (!corpo) return c.json({ erro: 'corpo_invalido' }, 400);
    const { de, para } = pontas;
    if (de === 'nao_existe' || para === 'nao_existe') return naoEncontrado(c);
    if (!de || !para) return c.json({ erro: 'sem_ponto' }, 400);
    const busca = tempoDoTrecho(c.env, ...ids(c), de, para);
    // Se a pessoa fechar o app no meio, o pedido já contado termina e fica gravado.
    depois(c, busca);
    const resposta = await busca;
    return c.json(resposta, 'chave' in resposta ? 200 : 202);
  });
}
