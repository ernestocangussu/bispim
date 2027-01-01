// Rotas /api/viagens/:id/reservas (F03). Registradas no roteador das viagens, que já aplica semCache, exigirOrigem e
// exigirSessao (com o X-Conta), nesta ordem, antes do corpo e da permissão.
import type { Context, Hono } from 'hono';
import { conferirNome } from '../shared/nome';
import {
  ARQUIVO_MAX_BYTES,
  BYTES_POR_MB,
  contarTexto,
  DETALHES_MAX,
  LOCAL_MAX,
  LOCALIZADOR_MAX,
  localParaUtc,
  nomeDeArquivoValido,
  PESSOAS_MAX,
  TIPOS_ARQUIVO,
  TIPOS_RESERVA,
  tipoDoArquivo,
  TITULO_MAX,
  type TipoReserva,
} from '../shared/reserva';
import { lerLinkDoMaps, regraDoLink, type ErroDoLink } from '../shared/rota-maps';
import { CAMPOS_TRANSPORTE, camposDoTipo, LIMITES_TRANSPORTE, linkDeTelefone } from '../shared/transporte';
import { apagar, guardar, ler } from './arquivos';
import { depois, ehUuid, lerCampos, type ComSessao } from './pedido';
import { buscarPontos } from './pontos';
import {
  abrirAnexo,
  anexoRegistrado,
  conferirAnexo,
  criarReserva,
  editarReserva,
  excluirAnexo,
  excluirReserva,
  listarReservas,
  registrarAnexo,
  type DadosReserva,
  type Ponta,
  type RecusaReserva,
} from './reservas';

const STATUS = {
  nao_encontrado: 404,
  sem_permissao: 403,
  datas_invalidas: 400,
  inicio_fora_da_viagem: 400,
  fim_fora_da_viagem: 400,
  pessoas_invalidas: 400,
  link_obrigatorio: 400,
  link_nao_usado: 400,
  campo_nao_usado: 400,
  reserva_mudou: 409,
  ja_salvo: 409,
  limite_de_reservas: 409,
  limite_de_anexos: 409,
  espaco_da_viagem: 409,
  espaco_esgotado: 507,
} as const satisfies Record<RecusaReserva, number>;

type C = Context<ComSessao>;

const recusar = (c: C, erro: RecusaReserva) => c.json({ erro }, STATUS[erro]);

/** Apaga as chaves no KV depois da resposta; as falhas vão para o log (arquivos.ts). */
export const apagarDepois = (c: C, chaves: string[]) => {
  if (chaves.length > 0) depois(c, apagar(c.env.ANEXOS, chaves));
};

/** Teto da soma dos anexos no ambiente, em bytes. Sem um número válido em ANEXOS_MAX_MB, nada é aceito. */
function tetoDoAmbiente(env: Env): number {
  const mb = Number(env.ANEXOS_MAX_MB);
  return Number.isFinite(mb) && mb > 0 ? mb * BYTES_POR_MB : 0;
}

// ---- Corpo da reserva ----

type ErroDeDados =
  | 'corpo_invalido'
  | 'tipo_invalido'
  | 'titulo_invalido'
  | 'datas_invalidas'
  | 'hora_inexistente'
  | 'texto_longo'
  | 'pessoas_invalidas'
  | 'link_obrigatorio'
  | 'link_nao_usado'
  | 'campo_nao_usado'
  | 'telefone_invalido'
  | ErroDoLink;

const CAMPOS = [
  'tipo',
  'titulo',
  'inicio',
  'fim',
  'origem',
  'destino',
  'localizador',
  'detalhes',
  'pessoas',
  'mapsLink',
  ...CAMPOS_TRANSPORTE,
] as const;
// Só ao criar: o id criado no aparelho (I15).
const CAMPOS_NOVA = [...CAMPOS, 'id'] as const;
// Só na edição: o `atualizado_em` lido pela tela (F17, PR 3).
const CAMPOS_EDICAO = [...CAMPOS, 'versao'] as const;
const TEXTOS = { origem: LOCAL_MAX, destino: LOCAL_MAX, localizador: LOCALIZADOR_MAX, detalhes: DETALHES_MAX } as const;
// Folga para um texto longo demais ainda receber texto_longo, e não corpo_invalido.
const CORPO_RESERVA_MAX = 60_000;

/** `{local, fuso}` com a hora convertida para UTC. */
function lerPonta(bruto: unknown): Ponta | ErroDeDados {
  if (typeof bruto !== 'object' || bruto === null || Array.isArray(bruto)) return 'datas_invalidas';
  if (!Object.keys(bruto).every((k) => k === 'local' || k === 'fuso')) return 'corpo_invalido';
  const { local, fuso } = bruto as { local?: unknown; fuso?: unknown };
  if (typeof local !== 'string' || typeof fuso !== 'string') return 'datas_invalidas';
  const utc = localParaUtc(local, fuso);
  if (utc === null) return 'datas_invalidas';
  if (utc === 'hora_inexistente') return 'hora_inexistente';
  return { local, fuso, utc };
}

/**
 * Confere os campos presentes. No POST, tipo, título e início são obrigatórios. No PATCH, `versao` (o
 * `atualizado_em` que a tela leu) é obrigatória; sem ela, ou fora do formato, corpo_invalido.
 */
async function lerReserva(req: Request, criando: boolean): Promise<DadosReserva | ErroDeDados> {
  const corpo: Partial<Record<(typeof CAMPOS_NOVA | typeof CAMPOS_EDICAO)[number], unknown>> | null = await lerCampos(
    req,
    criando ? CAMPOS_NOVA : CAMPOS_EDICAO,
    CORPO_RESERVA_MAX,
  );
  if (!corpo) return 'corpo_invalido';
  const dados: DadosReserva = {};
  if (corpo.id !== undefined) {
    if (!ehUuid(corpo.id)) return 'corpo_invalido';
    dados.id = corpo.id;
  }
  if (!criando) {
    if (typeof corpo.versao !== 'number' || !Number.isSafeInteger(corpo.versao) || corpo.versao < 0) {
      return 'corpo_invalido';
    }
    dados.versao = corpo.versao;
  }
  if (corpo.tipo !== undefined || criando) {
    if (!TIPOS_RESERVA.includes(corpo.tipo as TipoReserva)) return 'tipo_invalido';
    dados.tipo = corpo.tipo as TipoReserva;
  }
  if (corpo.titulo !== undefined || criando) {
    const titulo = conferirNome(corpo.titulo, TITULO_MAX);
    if (!('nome' in titulo)) return 'titulo_invalido';
    dados.titulo = titulo.nome;
  }
  if (corpo.inicio !== undefined || criando) {
    const inicio = lerPonta(corpo.inicio);
    if (typeof inicio === 'string') return inicio;
    dados.inicio = inicio;
  }
  if (corpo.fim !== undefined) {
    if (corpo.fim === null) dados.fim = null;
    else {
      const fim = lerPonta(corpo.fim);
      if (typeof fim === 'string') return fim;
      dados.fim = fim;
    }
  }
  // Com as duas pontas no pedido, confere aqui; com uma só, no UPDATE (reservas.ts).
  if (dados.inicio && dados.fim && dados.fim.utc < dados.inicio.utc) return 'datas_invalidas';
  for (const [campo, max] of Object.entries(TEXTOS) as [keyof typeof TEXTOS, number][]) {
    const valor = corpo[campo];
    if (valor === undefined) continue;
    if (valor !== null && typeof valor !== 'string') return 'corpo_invalido';
    const texto = valor?.trim() || null;
    if (texto !== null && contarTexto(texto, max) > max) return 'texto_longo';
    dados[campo] = texto;
  }
  if (corpo.pessoas !== undefined) {
    const pessoas = corpo.pessoas ?? [];
    if (
      !Array.isArray(pessoas) ||
      pessoas.length > PESSOAS_MAX ||
      !pessoas.every((p) => typeof p === 'string') ||
      new Set(pessoas).size !== pessoas.length
    ) {
      return 'pessoas_invalidas';
    }
    dados.pessoas = pessoas as string[];
  }
  if (corpo.mapsLink !== undefined) {
    if (corpo.mapsLink !== null && typeof corpo.mapsLink !== 'string') return 'corpo_invalido';
    const link = corpo.mapsLink?.trim() || null;
    if (link !== null && dados.tipo && regraDoLink(dados.tipo) === 'nao_usa') return 'link_nao_usado';
    dados.lugar = null;
    if (link !== null) {
      // O ponto gravado é sempre o lido aqui.
      const lido = lerLinkDoMaps(link);
      if ('erro' in lido) return lido.erro;
      dados.lugar =
        'lugar' in lido
          ? { link, lat: null, lng: null, lugar: lido.lugar }
          : { link, lat: lido.lat, lng: lido.lng, lugar: null };
    }
  }
  // No POST, a falta do link obrigatório é recusada antes do transporte (esclarecimento 3 da spec).
  // Na edição, o tipo ou o link que faltam no pedido são os gravados: quem confere é o UPDATE (reservas.ts).
  if (criando && !dados.lugar && regraDoLink(dados.tipo!) === 'obrigatorio') return 'link_obrigatorio';
  // Transporte (F17): texto aparado, vazio = null. A ordem das recusas vale para o corpo inteiro (esclarecimento 3
  // da spec), em fases sobre todos os campos: corpo_invalido, campo_nao_usado, texto_longo, telefone_invalido.
  // Com o tipo no pedido, um campo que ele não usa é recusado aqui; sem ele, vale o tipo gravado, conferido no
  // UPDATE (reservas.ts), depois do formato.
  const transporte: [(typeof CAMPOS_TRANSPORTE)[number], string | null][] = [];
  for (const campo of CAMPOS_TRANSPORTE) {
    const valor = corpo[campo];
    if (valor === undefined) continue;
    if (valor !== null && typeof valor !== 'string') return 'corpo_invalido';
    transporte.push([campo, valor?.trim() || null]);
  }
  if (dados.tipo) {
    const usados = camposDoTipo(dados.tipo);
    if (transporte.some(([campo, texto]) => texto !== null && !usados.includes(campo))) return 'campo_nao_usado';
  }
  for (const [campo, texto] of transporte) {
    if (texto !== null && contarTexto(texto, LIMITES_TRANSPORTE[campo]) > LIMITES_TRANSPORTE[campo]) {
      return 'texto_longo';
    }
  }
  for (const [campo, texto] of transporte) {
    if (campo === 'telefone' && texto !== null && linkDeTelefone(texto) === null) return 'telefone_invalido';
    dados[campo] = texto;
  }
  return dados;
}

// ---- Download ----

/** Percent-encoding da RFC 5987, inclusive os caracteres que o encodeURIComponent deixa passar. */
const rfc5987 = (nome: string) =>
  encodeURIComponent(nome).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function registrarRotasReservas(rotas: Hono<ComSessao>) {
  const ids = (c: C) => [c.req.param('id')!, c.get('userId')] as const;

  rotas.get('/:id/reservas', async (c) => {
    const lista = await listarReservas(c.env.DB, ...ids(c));
    if (!lista) return recusar(c, 'nao_encontrado');
    depois(c, buscarPontos(c.env, c.req.param('id')));
    return c.json(lista);
  });

  rotas.post('/:id/reservas', async (c) => {
    const dados = await lerReserva(c.req.raw, true);
    if (typeof dados === 'string') return c.json({ erro: dados }, 400);
    const { tipo, titulo, inicio } = dados;
    const criada = await criarReserva(c.env.DB, ...ids(c), { ...dados, tipo: tipo!, titulo: titulo!, inicio: inicio! });
    return typeof criada === 'string' ? recusar(c, criada) : c.json(criada, 201);
  });

  rotas.patch('/:id/reservas/:reservaId', async (c) => {
    const dados = await lerReserva(c.req.raw, false);
    if (typeof dados === 'string') return c.json({ erro: dados }, 400);
    const recusa = await editarReserva(c.env.DB, ...ids(c), c.req.param('reservaId'), dados);
    return recusa ? recusar(c, recusa) : c.json({ ok: true });
  });

  rotas.delete('/:id/reservas/:reservaId', async (c) => {
    const resultado = await excluirReserva(c.env.DB, ...ids(c), c.req.param('reservaId'));
    if (typeof resultado === 'string') return recusar(c, resultado);
    apagarDepois(c, resultado.chaves);
    return c.body(null, 204);
  });

  rotas.post('/:id/reservas/:reservaId/anexos', async (c) => {
    const nome = c.req.query('nome');
    if (!nomeDeArquivoValido(nome)) return c.json({ erro: 'nome_de_arquivo_invalido' }, 400);
    const tipo = tipoDoArquivo(nome);
    if (!tipo) return c.json({ erro: 'tipo_de_arquivo' }, 400);
    // O tamanho vem do Content-Length; o FixedLengthStream em arquivos.ts recusa bytes a mais ou a menos.
    const declarado = c.req.header('content-length');
    if (declarado === undefined || !/^\d{1,15}$/.test(declarado)) return c.json({ erro: 'tamanho_ausente' }, 411);
    const tamanho = Number(declarado);
    if (tamanho > ARQUIVO_MAX_BYTES) return c.json({ erro: 'arquivo_grande' }, 413);
    if (tamanho === 0) return c.json({ erro: 'arquivo_vazio' }, 400);
    const corpo = c.req.raw.body;
    if (!corpo) return c.json({ erro: 'tamanho_errado' }, 400);

    const [viagemId, userId] = ids(c);
    const reservaId = c.req.param('reservaId');
    const teto = tetoDoAmbiente(c.env);
    const antes = await conferirAnexo(c.env.DB, viagemId, userId, reservaId, tamanho, teto);
    if (antes) return recusar(c, antes);

    const anexo = { id: crypto.randomUUID(), chave: crypto.randomUUID(), nome, tipo, tamanho };
    const guardado = await guardar(c.env.ANEXOS, anexo.chave, corpo, tamanho);
    if (guardado !== 'ok') {
      // O KV não deve ter gravado um fluxo interrompido; apagar garante, antes da resposta.
      await apagar(c.env.ANEXOS, [anexo.chave]);
      return guardado === 'tamanho_errado'
        ? c.json({ erro: 'tamanho_errado' }, 400)
        : c.json({ erro: 'falha_ao_guardar' }, 503);
    }

    let recusa: RecusaReserva | null;
    try {
      recusa = await registrarAnexo(c.env.DB, viagemId, userId, reservaId, anexo, teto);
    } catch (erro) {
      // O registro pode ter valido, e só a resposta do banco se perdeu. Sem saber, o arquivo fica: uma sobra não aparece
      // para ninguém, e um anexo sem arquivo não abre nunca mais.
      const registrado = await anexoRegistrado(c.env.DB, anexo).catch(() => null);
      if (registrado === false) await apagar(c.env.ANEXOS, [anexo.chave]);
      if (!registrado) throw erro;
      console.error('anexos: registrado, com a resposta do banco perdida', erro);
      recusa = null;
    }
    if (recusa) {
      // Reserva apagada, permissão perdida ou limite atingido durante o envio: o arquivo sai na hora.
      await apagar(c.env.ANEXOS, [anexo.chave]);
      return recusar(c, recusa);
    }
    return c.json({ id: anexo.id, nome, tipo, tamanho }, 201);
  });

  rotas.get('/:id/reservas/:reservaId/anexos/:anexoId', async (c) => {
    const anexo = await abrirAnexo(c.env.DB, ...ids(c), c.req.param('reservaId'), c.req.param('anexoId'));
    if (!anexo) return recusar(c, 'nao_encontrado');
    // Linha no D1 sem o arquivo no KV: ainda não chegou a este local (consistência do KV), ou se perdeu.
    const corpo = await ler(c.env.ANEXOS, anexo.chave);
    if (!corpo) return c.json({ erro: 'anexo_indisponivel' }, 503);
    return new Response(corpo, {
      headers: {
        'content-type': TIPOS_ARQUIVO[anexo.tipo].contentType,
        'content-disposition': `attachment; filename*=UTF-8''${rfc5987(anexo.nome)}`,
        'content-security-policy': "sandbox; default-src 'none'",
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
      },
    });
  });

  rotas.delete('/:id/reservas/:reservaId/anexos/:anexoId', async (c) => {
    const resultado = await excluirAnexo(c.env.DB, ...ids(c), c.req.param('reservaId'), c.req.param('anexoId'));
    if (typeof resultado === 'string') return recusar(c, resultado);
    apagarDepois(c, resultado.chaves);
    return c.body(null, 204);
  });
}
