// Rotas /api/viagens/:id/ordem (F12). Registradas no roteador das viagens, que já aplica semCache, exigirOrigem e
// exigirSessao (com o X-Conta), nesta ordem, antes do corpo e da permissão.
import type { Context, Hono } from 'hono';
import { ITENS_POR_DIA_MAX } from '../shared/roteiro';
import { dataValida } from '../shared/viagem';
import { gravarOrdem, lerOrdem, type OrdemDoDia, type RecusaOrdem } from './ordem';
import { lerCampos, type ComSessao } from './pedido';

const STATUS = {
  nao_encontrado: 404,
  sem_permissao: 403,
  ordem_mudou: 409,
} as const satisfies Record<RecusaOrdem, number>;

type C = Context<ComSessao>;

const recusar = (c: C, erro: RecusaOrdem) => c.json({ erro }, STATUS[erro]);

const ID_MAX = 64;
// Cabe a maior lista aceita, mesmo com todos os caracteres escritos como \uXXXX.
const CORPO_ORDEM_MAX = 200_000;

const idAceito = (id: unknown): id is string => typeof id === 'string' && id !== '' && id.length <= ID_MAX;

/** null: corpo_invalido. */
async function lerNova(req: Request): Promise<OrdemDoDia | null> {
  const corpo = await lerCampos(req, ['itens', 'rev'], CORPO_ORDEM_MAX);
  if (!corpo) return null;
  const { itens, rev } = corpo;
  if (typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev < 0) return null;
  if (!Array.isArray(itens) || itens.length > ITENS_POR_DIA_MAX || !itens.every(idAceito)) return null;
  return new Set(itens).size === itens.length ? { itens, rev } : null;
}

export function registrarRotasOrdem(rotas: Hono<ComSessao>) {
  const ids = (c: C) => [c.req.param('id')!, c.get('userId')] as const;

  rotas.get('/:id/ordem', async (c) => {
    const ordem = await lerOrdem(c.env.DB, ...ids(c));
    return ordem ? c.json(ordem) : recusar(c, 'nao_encontrado');
  });

  rotas.put('/:id/ordem/:dia', async (c) => {
    const nova = await lerNova(c.req.raw);
    if (!nova) return c.json({ erro: 'corpo_invalido' }, 400);
    const dia = c.req.param('dia');
    if (!dataValida(dia)) return c.json({ erro: 'dia_invalido' }, 400);
    const gravada = await gravarOrdem(c.env.DB, ...ids(c), dia, nova);
    return typeof gravada === 'string' ? recusar(c, gravada) : c.json({ ok: true, rev: gravada.rev });
  });
}
