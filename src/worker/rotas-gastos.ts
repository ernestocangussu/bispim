// Rotas /api/viagens/:id/gastos (com /:gastoId, /restaurar e /versoes), /cotacao, /acertos e /membros/:userId/contas (F05).
// Registradas no roteador das viagens, que já aplica semCache, exigirOrigem e exigirSessao (com o X-Conta), nesta ordem. Quem não é da viagem recebe 404 com qualquer pedido.
import type { Context, Hono } from 'hono';
import { DESCRICAO_MAX, diaAceito, ehMoeda, soDeQuemPagou, VALOR_MAX, valorAceito } from '../shared/gasto';
import { conferirNome } from '../shared/nome';
import { MEMBROS_MAX } from '../shared/viagem';
import { contasComOutros, desfazerAcerto, marcarAcerto, type NovoAcerto, type RecusaAcerto } from './acertos';
import { cotacaoDoDia } from './cotacao';
import { lancarGasto, listarGastos, souMembro, type PedidoDeGasto } from './gastos';
import {
  editarGasto,
  excluirGasto,
  recusaDeAcesso,
  restaurarGasto,
  versoesDoGasto,
  type RecusaDeExcluirGasto,
  type RecusaDeMudar,
} from './mudancas-gasto';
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
  sem_permissao: 403,
  gasto_mudou: 409,
  limite_de_mudancas: 409,
  corpo_invalido: 400,
} as const satisfies Record<RecusaDeMudar['erro'], number>;

const STATUS_DE_EXCLUIR = {
  nao_encontrado: 404,
  sem_permissao: 403,
  corpo_invalido: 400,
  gasto_mudou: 409,
} as const satisfies Record<RecusaDeExcluirGasto, number>;

const STATUS_DE_ACERTO = {
  nao_encontrado: 404,
  saldo_mudou: 409,
  acerto_ja_salvo: 409,
  limite_de_acertos: 409,
} as const satisfies Record<RecusaAcerto['erro'], number>;

type C = Context<ComSessao>;
type ErroDeDados =
  | 'corpo_invalido'
  | 'descricao_invalida'
  | 'valor_invalido'
  | 'dia_invalido'
  | 'sem_pessoas'
  | 'voce_nao_esta_no_gasto'
  | 'partes_invalidas';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ehUuid = (id: unknown): id is string => typeof id === 'string' && UUID.test(id);
const ehRev = (rev: unknown): rev is number => Number.isSafeInteger(rev);
const CAMPOS = [
  'descricao',
  'dia',
  'moeda',
  'valor',
  'pagador',
  'pessoas',
  'moedaGrupo',
  'total',
  'informado',
  'partes',
] as const;

const ehObjeto = (bruto: unknown): bruto is Record<string, unknown> =>
  typeof bruto === 'object' && bruto !== null && !Array.isArray(bruto);

/** Uma parte para cada um em `pessoas`, e nada além disso, somando `total`. */
function partesValem(
  partes: Record<string, unknown>,
  pessoas: string[],
  total: number,
): partes is Record<string, number> {
  const valores = Object.values(partes);
  return (
    valores.length === pessoas.length &&
    pessoas.every((p) => Object.hasOwn(partes, p)) &&
    valores.every((v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= VALOR_MAX) &&
    (valores as number[]).reduce((soma, v) => soma + v, 0) === total
  );
}

/** Lançar leva o `id`; corrigir, a `rev` que a pessoa viu. */
async function lerPedido<Chave extends 'id' | 'rev', Valor>(
  req: Request,
  userId: string,
  chave: Chave,
  ehValor: (bruto: unknown) => bruto is Valor,
): Promise<{ chave: Valor; pedido: PedidoDeGasto } | ErroDeDados> {
  const corpo = await lerCampos<Chave | (typeof CAMPOS)[number]>(req, [chave, ...CAMPOS]);
  if (!corpo) return 'corpo_invalido';
  const valorDaChave = corpo[chave];
  const { dia, moeda, valor, pagador, pessoas, total, informado } = corpo;
  const partes: unknown = corpo.partes;
  const moedaGrupo: unknown = corpo.moedaGrupo ?? null;
  if (!ehValor(valorDaChave) || !ehMoeda(moeda) || !idAceito(pagador)) return 'corpo_invalido';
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
  const soDele = soDeQuemPagou(pagador, pessoas);
  if (moedaGrupo === null && !soDele) return 'corpo_invalido';
  const pedido = { descricao: descricao.nome, dia, moeda, valor, pagador, pessoas, moedaGrupo, total, informado };
  if (partes === undefined || partes === null) return { chave: valorDaChave, pedido: { ...pedido, partes } };
  if (soDele || !ehObjeto(partes)) return 'corpo_invalido';
  if (!partesValem(partes, pessoas, total)) return 'partes_invalidas';
  return { chave: valorDaChave, pedido: { ...pedido, partes } };
}

async function lerNovoAcerto(req: Request): Promise<NovoAcerto | 'corpo_invalido' | 'valor_invalido'> {
  const corpo = await lerCampos(req, ['id', 'de', 'para', 'valor', 'dividaVista', 'moedaVista']);
  if (!corpo) return 'corpo_invalido';
  const { id, de, para, valor, dividaVista, moedaVista } = corpo;
  if (!ehUuid(id) || !idAceito(de) || !idAceito(para)) return 'corpo_invalido';
  if (!ehMoeda(moedaVista)) return 'corpo_invalido';
  if (!valorAceito(valor) || !Number.isSafeInteger(dividaVista) || (dividaVista as number) < 1) return 'valor_invalido';
  return { id, de, para, valor, dividaVista: dividaVista as number, moedaVista };
}

/** A do corpo `{rev}`; null se ele não vale. */
async function lerRev(c: C): Promise<number | null> {
  const rev = (await lerCampos(c.req.raw, ['rev']))?.rev;
  return ehRev(rev) ? rev : null;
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
    const novo = await lerPedido(c.req.raw, c.get('userId'), 'id', ehUuid);
    if (typeof novo === 'string')
      return (await souMembro(c.env.DB, ...ids(c))) ? c.json({ erro: novo }, 400) : naoEncontrado(c);
    const resultado = await lancarGasto(c.env.DB, ...ids(c), { ...novo.pedido, id: novo.chave });
    if ('erro' in resultado) return c.json(resultado, STATUS[resultado.erro]);
    return c.json({ gasto: resultado.gasto }, resultado.criado ? 201 : 200);
  });

  rotas.delete('/:id/gastos/:gastoId', async (c) => {
    const recusa = await excluirGasto(c.env.DB, ...ids(c), c.req.param('gastoId'), await lerRev(c));
    return recusa ? c.json({ erro: recusa }, STATUS_DE_EXCLUIR[recusa]) : c.body(null, 204);
  });

  /** O corpo não vale: antes de dizer por quê, quem não vê o gasto recebe 404, e quem não pode mudá-lo, 403. */
  async function recusarCorpo(c: C, gastoId: string, erro: ErroDeDados) {
    const recusa = await recusaDeAcesso(c.env.DB, ...ids(c), gastoId);
    return recusa ? c.json({ erro: recusa }, STATUS[recusa]) : c.json({ erro }, 400);
  }

  rotas.put('/:id/gastos/:gastoId', async (c) => {
    const gastoId = c.req.param('gastoId');
    const novo = await lerPedido(c.req.raw, c.get('userId'), 'rev', ehRev);
    if (typeof novo === 'string') return recusarCorpo(c, gastoId, novo);
    const resultado = await editarGasto(c.env.DB, ...ids(c), gastoId, novo.chave, novo.pedido);
    return 'erro' in resultado ? c.json(resultado, STATUS[resultado.erro]) : c.json(resultado);
  });

  rotas.post('/:id/gastos/:gastoId/restaurar', async (c) => {
    const gastoId = c.req.param('gastoId');
    const rev = await lerRev(c);
    if (rev === null) return recusarCorpo(c, gastoId, 'corpo_invalido');
    const resultado = await restaurarGasto(c.env.DB, ...ids(c), gastoId, rev);
    return 'erro' in resultado ? c.json(resultado, STATUS[resultado.erro]) : c.json(resultado);
  });

  rotas.get('/:id/gastos/:gastoId/versoes', async (c) => {
    const historico = await versoesDoGasto(c.env.DB, ...ids(c), c.req.param('gastoId'));
    return historico ? c.json(historico) : naoEncontrado(c);
  });

  // ---- Acertos ----

  rotas.post('/:id/acertos', async (c) => {
    const novo = await lerNovoAcerto(c.req.raw);
    if (typeof novo === 'string')
      return (await souMembro(c.env.DB, ...ids(c))) ? c.json({ erro: novo }, 400) : naoEncontrado(c);
    const resultado = await marcarAcerto(c.env.DB, ...ids(c), novo);
    if ('erro' in resultado) return c.json(resultado, STATUS_DE_ACERTO[resultado.erro]);
    return c.json({ acerto: resultado.acerto }, resultado.criado ? 201 : 200);
  });

  rotas.delete('/:id/acertos/:acertoId', async (c) =>
    (await desfazerAcerto(c.env.DB, ...ids(c), c.req.param('acertoId'))) ? c.body(null, 204) : naoEncontrado(c),
  );

  rotas.get('/:id/membros/:userId/contas', async (c) => {
    const abertasComOutros = await contasComOutros(c.env.DB, ...ids(c), c.req.param('userId'));
    return abertasComOutros === null ? naoEncontrado(c) : c.json({ abertasComOutros });
  });
}
