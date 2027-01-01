// Rotas /api/viagens/:id/checklist (F19). Registradas no roteador das viagens, que já aplica semCache, exigirOrigem e
// exigirSessao (com o X-Conta), nesta ordem, antes do corpo e da permissão.
import type { Context, Hono } from 'hono';
import { conferirTexto, ehAlcance, type Alcance } from '../shared/checklist';
import {
  criarItem,
  desmarcarItem,
  editarItem,
  excluirItem,
  listarChecklist,
  marcarItem,
  type ItemMudou,
  type RecusaChecklist,
} from './checklist';
import { ehUuid, idAceito, lerCampos, type ComSessao } from './pedido';

const STATUS = {
  nao_encontrado: 404,
  sem_permissao: 403,
  item_ja_salvo: 409,
  limite_de_itens: 409,
  marca_mudou: 409,
  corpo_invalido: 400,
} as const satisfies Record<RecusaChecklist, number>;

type C = Context<ComSessao>;
type ErroDeDados = 'corpo_invalido' | 'texto_invalido';

const recusar = (c: C, erro: RecusaChecklist | ItemMudou) =>
  typeof erro === 'string'
    ? c.json({ erro }, STATUS[erro])
    : c.json({ erro: 'item_mudou' as const, texto: erro.textoAtual }, 409);

async function lerNovo(req: Request): Promise<{ id: string; texto: string; alcance: Alcance } | ErroDeDados> {
  const corpo = await lerCampos(req, ['id', 'texto', 'alcance']);
  if (!corpo || !ehUuid(corpo.id) || !ehAlcance(corpo.alcance)) return 'corpo_invalido';
  const conferido = conferirTexto(corpo.texto);
  return 'texto' in conferido ? { id: corpo.id, texto: conferido.texto, alcance: corpo.alcance } : 'texto_invalido';
}

async function lerMarca(req: Request): Promise<{ marcada: boolean; de?: string } | 'corpo_invalido'> {
  const corpo = await lerCampos(req, ['marcada', 'de']);
  if (!corpo || typeof corpo.marcada !== 'boolean') return 'corpo_invalido';
  if (corpo.de !== undefined && !idAceito(corpo.de)) return 'corpo_invalido';
  return { marcada: corpo.marcada, de: corpo.de };
}

async function lerEdicao(req: Request): Promise<{ texto: string; antes: string } | ErroDeDados> {
  const corpo = await lerCampos(req, ['texto', 'antes']);
  if (!corpo || typeof corpo.antes !== 'string') return 'corpo_invalido';
  const conferido = conferirTexto(corpo.texto);
  return 'texto' in conferido ? { texto: conferido.texto, antes: corpo.antes } : 'texto_invalido';
}

export function registrarRotasChecklist(rotas: Hono<ComSessao>) {
  const ids = (c: C) => [c.req.param('id')!, c.get('userId')] as const;

  rotas.get('/:id/checklist', async (c) => {
    const lista = await listarChecklist(c.env.DB, ...ids(c));
    return lista ? c.json(lista) : recusar(c, 'nao_encontrado');
  });

  rotas.post('/:id/checklist', async (c) => {
    const novo = await lerNovo(c.req.raw);
    if (typeof novo === 'string') return c.json({ erro: novo }, 400);
    const fim = await criarItem(c.env.DB, ...ids(c), novo);
    return typeof fim === 'string' ? recusar(c, fim) : c.json({ id: novo.id }, fim.criado ? 201 : 200);
  });

  rotas.put('/:id/checklist/:itemId/marca', async (c) => {
    const marca = await lerMarca(c.req.raw);
    if (typeof marca === 'string') return c.json({ erro: marca }, 400);
    const itemId = c.req.param('itemId');
    const recusa = marca.marcada
      ? await marcarItem(c.env.DB, ...ids(c), itemId)
      : await desmarcarItem(c.env.DB, ...ids(c), itemId, marca.de);
    return recusa ? recusar(c, recusa) : c.json({ ok: true });
  });

  rotas.patch('/:id/checklist/:itemId', async (c) => {
    const edicao = await lerEdicao(c.req.raw);
    if (typeof edicao === 'string') return c.json({ erro: edicao }, 400);
    const recusa = await editarItem(c.env.DB, ...ids(c), c.req.param('itemId'), edicao);
    return recusa ? recusar(c, recusa) : c.json({ ok: true });
  });

  rotas.delete('/:id/checklist/:itemId', async (c) => {
    const recusa = await excluirItem(c.env.DB, ...ids(c), c.req.param('itemId'));
    return recusa ? recusar(c, recusa) : c.body(null, 204);
  });
}
