// Rotas /api/viagens/:id/lugares (F10). Registradas no roteador das viagens, que já aplica semCache, exigirOrigem e
// exigirSessao (com o X-Conta), nesta ordem, antes do corpo e da permissão.
import type { Context, Hono } from 'hono';
import { conferirNota, DIAS_POR_LUGAR_MAX, NOME_LUGAR_MAX } from '../shared/lugar';
import { conferirNome } from '../shared/nome';
import { chaveDoLugar, lerLinkDoMaps, type ErroDoLink } from '../shared/rota-maps';
import { dataValida } from '../shared/viagem';
import {
  criarLugar,
  editarLugar,
  excluirLugar,
  gravarNota,
  listarLugares,
  type NotaMudou,
  type NovoLugar,
  type RecusaLugar,
} from './lugares';
import { depois, lerCampos, lerCamposSeHouver, type ComSessao } from './pedido';
import { buscarPontos } from './pontos';

const STATUS = {
  nao_encontrado: 404,
  sem_permissao: 403,
  dia_fora_da_viagem: 400,
  lugar_repetido: 409,
  limite_de_lugares: 409,
  limite_de_notas: 409,
} as const satisfies Record<RecusaLugar, number>;

type C = Context<ComSessao>;
type ErroDeDados =
  | 'corpo_invalido'
  | 'link_obrigatorio'
  | 'nome_invalido'
  | 'dia_invalido'
  | 'nota_longa'
  | 'nota_invalida'
  | ErroDoLink;

const recusar = (c: C, erro: RecusaLugar | NotaMudou) =>
  typeof erro === 'string'
    ? c.json({ erro }, STATUS[erro])
    : c.json({ erro: 'nota_mudou' as const, nota: erro.notaAtual }, 409);

// Folga para um link, um nome ou uma lista longos demais ainda receberem o erro próprio, e não corpo_invalido.
const CORPO_LUGAR_MAX = 60_000;
// Duas notas de 5.000 unidades UTF-16 (o teto de conferirNota), mesmo com tudo escapado, e folga para a longa demais.
const CORPO_NOTA_MAX = 80_000;

/** O link e o que o servidor leu dele: o ponto gravado nunca vem do pedido. */
function lerLugar(bruto: string): Omit<NovoLugar, 'nome' | 'dias'> | ErroDeDados {
  const link = bruto.trim();
  if (!link) return 'link_obrigatorio';
  const lido = lerLinkDoMaps(link);
  if ('erro' in lido) return lido.erro;
  const chave = chaveDoLugar(link)!;
  return 'lugar' in lido
    ? { link, chave, lat: null, lng: null, lugar: lido.lugar }
    : { link, chave, lat: lido.lat, lng: lido.lng, lugar: null };
}

const nomeAceito = (bruto: unknown): string | null => {
  const conferido = conferirNome(bruto, NOME_LUGAR_MAX);
  return 'nome' in conferido ? conferido.nome : null;
};

const diasAceitos = (dias: unknown[]): dias is string[] =>
  dias.length <= DIAS_POR_LUGAR_MAX && dias.every(dataValida) && new Set(dias).size === dias.length;

async function lerNovo(req: Request): Promise<NovoLugar | ErroDeDados> {
  const corpo = await lerCampos(req, ['mapsLink', 'nome', 'dias'], CORPO_LUGAR_MAX);
  if (!corpo) return 'corpo_invalido';
  const { mapsLink = null, dias = [] } = corpo;
  if ((mapsLink !== null && typeof mapsLink !== 'string') || !Array.isArray(dias)) return 'corpo_invalido';
  const lugar = lerLugar(mapsLink ?? '');
  if (typeof lugar === 'string') return lugar;
  const nome = nomeAceito(corpo.nome);
  if (nome === null) return 'nome_invalido';
  return diasAceitos(dias) ? { ...lugar, nome, dias } : 'dia_invalido';
}

async function lerEdicao(req: Request): Promise<{ nome?: string; dias?: string[] } | ErroDeDados> {
  const corpo = await lerCampos(req, ['nome', 'dias'], CORPO_LUGAR_MAX);
  if (!corpo || (corpo.nome === undefined && corpo.dias === undefined)) return 'corpo_invalido';
  const { dias } = corpo;
  if (dias !== undefined && !Array.isArray(dias)) return 'corpo_invalido';
  const edicao: { nome?: string; dias?: string[] } = {};
  if (corpo.nome !== undefined) {
    const nome = nomeAceito(corpo.nome);
    if (nome === null) return 'nome_invalido';
    edicao.nome = nome;
  }
  if (dias !== undefined) {
    if (!diasAceitos(dias)) return 'dia_invalido';
    edicao.dias = dias;
  }
  return edicao;
}

const notaOuNull = (valor: unknown): valor is string | null => valor === null || typeof valor === 'string';

async function lerNota(req: Request): Promise<{ nota: string | null; antes: string | null } | ErroDeDados> {
  const corpo = await lerCampos(req, ['nota', 'antes'], CORPO_NOTA_MAX);
  if (!corpo || typeof corpo.nota !== 'string' || !notaOuNull(corpo.antes)) return 'corpo_invalido';
  const conferida = conferirNota(corpo.nota);
  if ('problema' in conferida) return conferida.problema === 'longoDemais' ? 'nota_longa' : 'nota_invalida';
  return { nota: conferida.nota, antes: corpo.antes };
}

export function registrarRotasLugares(rotas: Hono<ComSessao>) {
  const ids = (c: C) => [c.req.param('id')!, c.get('userId')] as const;

  rotas.get('/:id/lugares', async (c) => {
    const lista = await listarLugares(c.env.DB, ...ids(c));
    if (!lista) return recusar(c, 'nao_encontrado');
    depois(c, buscarPontos(c.env, c.req.param('id')));
    return c.json(lista);
  });

  rotas.post('/:id/lugares', async (c) => {
    const novo = await lerNovo(c.req.raw);
    if (typeof novo === 'string') return c.json({ erro: novo }, 400);
    const criado = await criarLugar(c.env.DB, ...ids(c), novo);
    return typeof criado === 'string' ? recusar(c, criado) : c.json(criado, 201);
  });

  rotas.patch('/:id/lugares/:lugarId', async (c) => {
    const edicao = await lerEdicao(c.req.raw);
    if (typeof edicao === 'string') return c.json({ erro: edicao }, 400);
    const recusa = await editarLugar(c.env.DB, ...ids(c), c.req.param('lugarId'), edicao);
    return recusa ? recusar(c, recusa) : c.json({ ok: true });
  });

  rotas.put('/:id/lugares/:lugarId/nota', async (c) => {
    const dados = await lerNota(c.req.raw);
    if (typeof dados === 'string') return c.json({ erro: dados }, 400);
    const recusa = await gravarNota(c.env.DB, ...ids(c), c.req.param('lugarId'), dados);
    return recusa ? recusar(c, recusa) : c.json({ nota: dados.nota });
  });

  rotas.delete('/:id/lugares/:lugarId', async (c) => {
    const corpo = await lerCamposSeHouver(c.req.raw, ['nota'], CORPO_NOTA_MAX);
    if (corpo === null || (corpo && !notaOuNull(corpo.nota))) return c.json({ erro: 'corpo_invalido' }, 400);
    const vista = corpo && { nota: corpo.nota as string | null };
    const recusa = await excluirLugar(c.env.DB, ...ids(c), c.req.param('lugarId'), vista);
    return recusa ? recusar(c, recusa) : c.body(null, 204);
  });
}
