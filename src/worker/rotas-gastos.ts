// Rotas /api/viagens/:id/gastos e /api/viagens/:id/cotacao (F05). Registradas no roteador das viagens, que já aplica
// semCache, exigirOrigem e exigirSessao (com o X-Conta), nesta ordem. Quem não é da viagem recebe 404 com qualquer pedido.
import type { Context, Hono } from 'hono';
import { DESCRICAO_MAX, diaAceito, ehMoeda, soDeQuemPagou, valorAceito } from '../shared/gasto';
import { conferirNome } from '../shared/nome';
import { MEMBROS_MAX } from '../shared/viagem';
import { cotacaoDoDia } from './cotacao';
import {
  excluirGasto,
  lancarGasto,
  listarGastos,
  souMembro,
  type NovoGasto,
  type RecusaDeExcluirGasto,
  type RecusaGasto,
} from './gastos';
import { depois, idAceito, lerCampos, type ComSessao } from './pedido';

const STATUS = {
  nao_encontrado: 404,
  valor_invalido: 400,
  pessoa_saiu: 409,
  sem_cotacao: 409,
  limite_de_gastos: 409,
  gasto_ja_salvo: 409,
  total_mudou: 409,
  moeda_do_grupo_mudou: 409,
} as const satisfies Record<RecusaGasto['erro'], number>;

const STATUS_DE_EXCLUIR = {
  nao_encontrado: 404,
  sem_permissao: 403,
  corpo_invalido: 400,
  gasto_mudou: 409,
} as const satisfies Record<RecusaDeExcluirGasto, number>;

type C = Context<ComSessao>;
type ErroDeDados =
  | 'corpo_invalido'
  | 'descricao_invalida'
  | 'valor_invalido'
  | 'dia_invalido'
  | 'sem_pessoas'
  | 'voce_nao_esta_no_gasto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CAMPOS = [
  'id',
  'descricao',
  'dia',
  'moeda',
  'valor',
  'pagador',
  'pessoas',
  'moedaGrupo',
  'total',
  'informado',
] as const;

async function lerNovo(req: Request, userId: string): Promise<NovoGasto | ErroDeDados> {
  const corpo = await lerCampos(req, CAMPOS);
  if (!corpo) return 'corpo_invalido';
  const { id, dia, moeda, valor, pagador, pessoas, moedaGrupo = null, total, informado } = corpo;
  if (typeof id !== 'string' || !UUID.test(id) || !ehMoeda(moeda) || !idAceito(pagador)) return 'corpo_invalido';
  if (moedaGrupo !== null && !ehMoeda(moedaGrupo)) return 'corpo_invalido';
  if (typeof informado !== 'boolean' || typeof valor !== 'number' || typeof total !== 'number') return 'corpo_invalido';
  if (!Array.isArray(pessoas) || pessoas.length > MEMBROS_MAX || !pessoas.every(idAceito)) return 'corpo_invalido';
  if (new Set(pessoas).size !== pessoas.length) return 'corpo_invalido';
  const descricao = conferirNome(corpo.descricao, DESCRICAO_MAX);
  if (!('nome' in descricao)) return 'descricao_invalida';
  if (!valorAceito(valor) || !valorAceito(total)) return 'valor_invalido';
  if (!diaAceito(dia, Date.now())) return 'dia_invalido';
  if (pessoas.length === 0) return 'sem_pessoas';
  if (pagador !== userId && !pessoas.includes(userId)) return 'voce_nao_esta_no_gasto';
  // Só o gasto de uma pessoa só não precisa dizer em que moeda o grupo divide.
  if (moedaGrupo === null && !soDeQuemPagou(pagador, pessoas)) return 'corpo_invalido';
  return { id, descricao: descricao.nome, dia, moeda, valor, pagador, pessoas, moedaGrupo, total, informado };
}

export function registrarRotasGastos(rotas: Hono<ComSessao>) {
  const ids = (c: C) => [c.req.param('id')!, c.get('userId')] as const;
  const naoEncontrado = (c: C) => c.json({ erro: 'nao_encontrado' }, 404);

  rotas.get('/:id/cotacao', async (c) => {
    if (!(await souMembro(c.env.DB, ...ids(c)))) return naoEncontrado(c);
    const dia = c.req.query('dia');
    if (!diaAceito(dia, Date.now())) return c.json({ erro: 'dia_invalido' }, 400);
    const busca = cotacaoDoDia(c.env, dia);
    // Se a pessoa fechar o app no meio, a cotação ainda fica gravada.
    depois(c, busca);
    const cotacao = await busca;
    return cotacao ? c.json(cotacao) : c.json({ erro: 'sem_cotacao' }, 503);
  });

  rotas.get('/:id/gastos', async (c) => {
    const lista = await listarGastos(c.env.DB, ...ids(c));
    return lista ? c.json(lista) : naoEncontrado(c);
  });

  rotas.post('/:id/gastos', async (c) => {
    const novo = await lerNovo(c.req.raw, c.get('userId'));
    if (typeof novo === 'string')
      return (await souMembro(c.env.DB, ...ids(c))) ? c.json({ erro: novo }, 400) : naoEncontrado(c);
    const resultado = await lancarGasto(c.env.DB, ...ids(c), novo);
    if ('erro' in resultado) return c.json(resultado, STATUS[resultado.erro]);
    return c.json({ gasto: resultado.gasto }, resultado.criado ? 201 : 200);
  });

  rotas.delete('/:id/gastos/:gastoId', async (c) => {
    const rev = (await lerCampos(c.req.raw, ['rev']))?.rev;
    const recusa = await excluirGasto(
      c.env.DB,
      ...ids(c),
      c.req.param('gastoId'),
      Number.isSafeInteger(rev) ? (rev as number) : null,
    );
    return recusa ? c.json({ erro: recusa }, STATUS_DE_EXCLUIR[recusa]) : c.body(null, 204);
  });
}
