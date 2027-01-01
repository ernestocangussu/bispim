// Rotas /api/viagens e /api/convites (F14). O limite por IP de /api/convites é aplicado em index.ts.
import { Hono, type Context } from 'hono';
import { PARAMETRO_CONVITE } from '../shared/convite';
import { dataValida, validarNomeViagem } from '../shared/viagem';
import type { Auth } from './auth';
import { aceitarConvite, consultarConvite } from './convite';
import { ehUuid, exigirOrigem, exigirSessao, lerCampos, lerTexto, semCache, type ComSessao } from './pedido';
import { registrarRotasCapa } from './rotas-capa';
import { registrarRotasChecklist } from './rotas-checklist';
import { registrarRotasGastos } from './rotas-gastos';
import { registrarRotasLugares } from './rotas-lugares';
import { registrarRotasOrdem } from './rotas-ordem';
import { registrarRotasTrechos } from './rotas-trechos';
import { apagarDepois, registrarRotasReservas } from './rotas-reservas';
import { lerSessao } from './sessao';
import {
  abrirViagem,
  cancelarConvite,
  cancelarTodos,
  convidar,
  criarViagem,
  editarViagem,
  excluirViagem,
  listarConvites,
  listarViagens,
  removerMembro,
  transferirViagem,
  type Edicao,
  type Recusa,
} from './viagens';

const STATUS = {
  nao_encontrado: 404,
  sem_permissao: 403,
  datas_invalidas: 400,
  ha_outros_membros: 409,
  ha_saldo_aberto: 409,
  criador_precisa_transferir: 409,
  limite_de_convites: 409,
  nao_e_membro_ativo: 409,
  limite_de_viagens: 409,
  ja_salvo: 409,
} as const satisfies Record<Recusa, number>;

const recusar = (c: Context, erro: Recusa) => c.json({ erro }, STATUS[erro]);
/** Corpo vazio se deu certo. */
const semConteudo = (c: Context, recusa: Recusa | null) => (recusa ? recusar(c, recusa) : c.body(null, 204));

type ErroDeDados = 'corpo_invalido' | 'nome_invalido' | 'datas_invalidas';

/** Confere os campos presentes. A ordem das datas, aqui, só quando vêm as duas. `id` só ao criar; a opção, só ao editar. */
async function lerEdicao(req: Request, criando: boolean): Promise<Edicao | ErroDeDados> {
  const corpo: Partial<Record<keyof Edicao, unknown>> | null = await lerCampos(req, [
    'nome',
    'dataInicio',
    'dataFim',
    criando ? 'id' : 'membrosConvidam',
  ]);
  if (!corpo) return 'corpo_invalido';
  const edicao: Edicao = {};
  if (corpo.id !== undefined) {
    if (!ehUuid(corpo.id)) return 'corpo_invalido';
    edicao.id = corpo.id;
  }
  const { dataInicio, dataFim, membrosConvidam } = corpo;
  if (corpo.nome !== undefined) {
    const nome = validarNomeViagem(corpo.nome);
    if (nome === null) return 'nome_invalido';
    edicao.nome = nome;
  }
  if (dataInicio !== undefined) {
    if (!dataValida(dataInicio)) return 'datas_invalidas';
    edicao.dataInicio = dataInicio;
  }
  if (dataFim !== undefined) {
    if (!dataValida(dataFim)) return 'datas_invalidas';
    edicao.dataFim = dataFim;
  }
  if (edicao.dataInicio && edicao.dataFim && edicao.dataFim < edicao.dataInicio) return 'datas_invalidas';
  if (membrosConvidam !== undefined) {
    if (typeof membrosConvidam !== 'boolean') return 'corpo_invalido';
    edicao.membrosConvidam = membrosConvidam;
  }
  return edicao;
}

export function criarRotasViagens(obterAuth: () => Auth) {
  const rotas = new Hono<ComSessao>();
  rotas.use('*', semCache, exigirOrigem, exigirSessao(obterAuth));

  rotas.get('/', async (c) => c.json(await listarViagens(c.env.DB, c.get('userId'))));

  rotas.post('/', async (c) => {
    const dados = await lerEdicao(c.req.raw, true);
    if (typeof dados === 'string') return c.json({ erro: dados }, 400);
    const { id, nome, dataInicio, dataFim } = dados;
    if (!nome) return c.json({ erro: 'nome_invalido' }, 400);
    if (!dataInicio || !dataFim) return c.json({ erro: 'datas_invalidas' }, 400);
    const criada = await criarViagem(c.env.DB, c.get('userId'), { id, nome, dataInicio, dataFim });
    return typeof criada === 'string' ? recusar(c, criada) : c.json(criada, 201);
  });

  rotas.get('/:id', async (c) => {
    const viagem = await abrirViagem(c.env.DB, c.req.param('id'), c.get('userId'));
    return viagem ? c.json(viagem) : recusar(c, 'nao_encontrado');
  });

  rotas.patch('/:id', async (c) => {
    const edicao = await lerEdicao(c.req.raw, false);
    if (typeof edicao === 'string') return c.json({ erro: edicao }, 400);
    const recusa = await editarViagem(c.env.DB, c.req.param('id'), c.get('userId'), edicao);
    return recusa ? recusar(c, recusa) : c.json({ ok: true });
  });

  rotas.delete('/:id', async (c) => {
    const resultado = await excluirViagem(c.env.DB, c.req.param('id'), c.get('userId'));
    if (typeof resultado === 'string') return recusar(c, resultado);
    // Reservas, anexos e a capa saíram pela cascata; os arquivos saem do KV depois da resposta (F03).
    apagarDepois(c, resultado.chaves);
    return c.body(null, 204);
  });

  rotas.post('/:id/convites', async (c) => {
    const convite = await convidar(c.env.DB, c.req.param('id'), c.get('userId'));
    if (typeof convite === 'string') return recusar(c, convite);
    const link = new URL('/', c.env.ORIGIN);
    link.searchParams.set(PARAMETRO_CONVITE, convite.token);
    return c.json({ id: convite.id, link: link.toString(), expiraEm: convite.expiraEm }, 201);
  });

  rotas.get('/:id/convites', async (c) => {
    const convites = await listarConvites(c.env.DB, c.req.param('id'), c.get('userId'));
    return convites ? c.json(convites) : recusar(c, 'nao_encontrado');
  });

  rotas.delete('/:id/convites', async (c) =>
    semConteudo(c, await cancelarTodos(c.env.DB, c.req.param('id'), c.get('userId'))),
  );

  rotas.delete('/:id/convites/:conviteId', async (c) =>
    semConteudo(c, await cancelarConvite(c.env.DB, c.req.param('id'), c.get('userId'), c.req.param('conviteId'))),
  );

  rotas.delete('/:id/membros/:userId', async (c) =>
    semConteudo(c, await removerMembro(c.env.DB, c.req.param('id'), c.get('userId'), c.req.param('userId'))),
  );

  rotas.post('/:id/transferir', async (c) => {
    const alvoId = await lerTexto(c.req.raw, 'userId');
    if (!alvoId) return c.json({ erro: 'corpo_invalido' }, 400);
    const recusa = await transferirViagem(c.env.DB, c.req.param('id'), c.get('userId'), alvoId);
    return recusa ? recusar(c, recusa) : c.json({ ok: true });
  });

  registrarRotasCapa(rotas);
  registrarRotasReservas(rotas);
  registrarRotasLugares(rotas);
  registrarRotasOrdem(rotas);
  registrarRotasTrechos(rotas);
  registrarRotasGastos(rotas);
  registrarRotasChecklist(rotas);

  return rotas;
}

export function criarRotasConvites(obterAuth: () => Auth) {
  const rotas = new Hono<ComSessao>();
  rotas.use('*', exigirOrigem);

  // Sem sessão (ou com cookie inválido), responde como antes e ignora o X-Conta. Com sessão, confere a conta
  // esperada (P64, P69) antes do corpo e do convite: 409 sem ler mais nada nem gravar.
  rotas.post('/consultar', async (c) => {
    const sessao = await lerSessao(obterAuth(), c.env, c.req.raw);
    if (sessao && c.req.raw.headers.get('x-conta') !== sessao.userId) return c.json({ erro: 'conta_mudou' }, 409);
    const token = await lerTexto(c.req.raw, 'token');
    if (token === null) return c.json({ erro: 'corpo_invalido' }, 400);
    const convite = await consultarConvite(c.env.DB, token, sessao?.userId ?? null);
    return convite ? c.json(convite) : c.json({ erro: 'convite_invalido' }, 404);
  });

  rotas.post('/aceitar', exigirSessao(obterAuth), async (c) => {
    const token = await lerTexto(c.req.raw, 'token');
    if (token === null) return c.json({ erro: 'corpo_invalido' }, 400);
    const entrada = await aceitarConvite(c.env.DB, token, c.get('userId'));
    if ('viagemId' in entrada) return c.json(entrada);
    return c.json(entrada, entrada.erro === 'convite_invalido' ? 404 : 409);
  });

  return rotas;
}
