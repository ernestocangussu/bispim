// Rotas /api/viagens/:id/capa (F16, PR 4b). Registradas no roteador das viagens, que já aplica semCache, exigirOrigem e
// exigirSessao. As imagens chegam prontas do navegador: aqui, só a conferência e a troca, que cabem em 10 ms de CPU.
import type { Context, Hono, MiddlewareHandler } from 'hono';
import {
  CAPA_MAX_BYTES,
  lerCidades,
  lerDadosDaCapa,
  lerNomeDaCidade,
  webpValido,
  type TemaDaCapa,
} from '../shared/capa';
import { apagar, guardarBytes, ler } from './arquivos';
import {
  antesDeLer,
  capaUsa,
  chaveDaImagem,
  chavesDa,
  porQueNaoTroca,
  removerCapa,
  semPermissao,
  situacaoDaCapa,
  trocarCapa,
  type Chaves,
  type RecusaCapa,
} from './capas';
import { depois, ehUuid, lerTexto, type ComSessao } from './pedido';

/** As duas imagens, os dados e as divisas do formulário. */
const CORPO_MAX = 2 * CAPA_MAX_BYTES + 10_000;
const ESPERA_DA_BUSCA_MS = 5_000;

const STATUS = {
  nao_encontrado: 404,
  sem_permissao: 403,
  capa_mudou: 409,
  limite_de_capas: 409,
  corpo_invalido: 400,
  falha_ao_guardar: 503,
} as const satisfies Record<RecusaCapa, number>;

type C = Context<ComSessao>;

const recusar = (c: C, erro: RecusaCapa) => c.json({ erro }, STATUS[erro]);

/** Buscar a cidade e salvar dividem o mesmo limite, por pessoa. */
const limitar: MiddlewareHandler<ComSessao> = async (c, next) => {
  const { success } = await c.env.LIMITE_CAPA.limit({ key: c.get('userId') });
  if (!success) return c.json({ erro: 'muitas_tentativas' }, 429);
  await next();
};

/** As três partes do formulário, uma de cada e nada mais; null se não for assim. */
async function lerPartes(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return null;
  }
  const [claro, escuro, dados] = ['claro', 'escuro', 'dados'].map((parte) => form.get(parte) as unknown);
  if ([...form.keys()].length !== 3) return null;
  if (!(claro instanceof File) || !(escuro instanceof File) || typeof dados !== 'string') return null;
  return { claro, escuro, dados };
}

/**
 * Procura a cidade na Geoapify; null se ela não respondeu como esperado. A chave e o texto vão no endereço do pedido: nem
 * ele nem o erro do `fetch` entram em log.
 */
async function procurarCidades(env: Env, texto: string) {
  const { GEOAPIFY_URL: base, GEOAPIFY_KEY: chave } = env;
  if (!base || !chave || !URL.canParse(base)) return null;
  const busca = new URLSearchParams({
    text: texto,
    type: 'city',
    lang: 'pt',
    limit: '5',
    format: 'json',
    apiKey: chave,
  });
  try {
    const resposta = await fetch(`${base.replace(/\/+$/, '')}/v1/geocode/search?${busca}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(ESPERA_DA_BUSCA_MS),
    });
    if (resposta.status !== 200) {
      void resposta.body?.cancel().catch(() => undefined);
      console.warn(`Busca de cidade: a Geoapify respondeu ${resposta.status}.`);
      return null;
    }
    const json = await resposta.json<{ results?: unknown } | null>();
    return Array.isArray(json?.results) ? lerCidades(json) : null;
  } catch {
    return null;
  }
}

export function registrarRotasCapa(rotas: Hono<ComSessao>) {
  const ids = (c: C) => [c.req.param('id')!, c.get('userId')] as const;

  rotas.post('/:id/capa/cidades', limitar, async (c) => {
    const texto = lerNomeDaCidade(await lerTexto(c.req.raw, 'texto'));
    if (texto === null) return recusar(c, 'corpo_invalido');
    const recusa = semPermissao(await situacaoDaCapa(c.env.DB, ...ids(c), null));
    if (recusa) return recusar(c, recusa);
    const cidades = await procurarCidades(c.env, texto);
    return cidades ? c.json({ cidades }) : c.json({ erro: 'busca_indisponivel' }, 503);
  });

  rotas.put('/:id/capa/:capaId', limitar, async (c) => {
    // O corpo grande demais é recusado sem ser lido.
    const declarado = c.req.header('content-length');
    if (declarado === undefined || !/^\d{1,15}$/.test(declarado)) return c.json({ erro: 'tamanho_ausente' }, 411);
    if (Number(declarado) > CORPO_MAX) return c.json({ erro: 'imagem_grande' }, 413);
    const [viagemId, userId] = ids(c);
    const capaId = c.req.param('capaId');
    if (!ehUuid(capaId)) return recusar(c, 'corpo_invalido');

    const situacao = await situacaoDaCapa(c.env.DB, viagemId, userId, capaId);
    const antes = antesDeLer(situacao, capaId);
    // A resposta do primeiro envio se perdeu: já está gravada.
    if (antes === 'repetida') return c.json({ ok: true });
    if (antes) return recusar(c, antes);

    const partes = await lerPartes(c.req.raw);
    if (!partes) return recusar(c, 'corpo_invalido');
    if (partes.claro.size > CAPA_MAX_BYTES || partes.escuro.size > CAPA_MAX_BYTES)
      return c.json({ erro: 'imagem_grande' }, 413);
    const imagens = await Promise.all([partes.claro.arrayBuffer(), partes.escuro.arrayBuffer()]);
    if (!imagens.every(webpValido)) return c.json({ erro: 'imagem_invalida' }, 400);
    const dados = lerDadosDaCapa(partes.dados);
    if (!dados) return recusar(c, 'corpo_invalido');
    // Quem decide é a troca, no banco. Conferir antes poupa as gravações no KV, que são poucas por dia.
    const recusa = porQueNaoTroca(situacao, capaId, dados.anterior);
    if (recusa && recusa !== 'repetida') return recusar(c, recusa);

    // Primeiro os arquivos, depois a linha do banco e só então os antigos saem: em toda falha, a capa de antes vale inteira.
    const chaves: Chaves = [crypto.randomUUID(), crypto.randomUUID()];
    const kv = c.env.ANEXOS;
    if (
      !(await guardarBytes(kv, [
        [chaves[0], imagens[0]],
        [chaves[1], imagens[1]],
      ]))
    ) {
      await apagar(kv, chaves);
      return recusar(c, 'falha_ao_guardar');
    }

    let troca: Awaited<ReturnType<typeof trocarCapa>>;
    try {
      troca = await trocarCapa(c.env.DB, viagemId, userId, capaId, dados, chaves);
    } catch (erro) {
      console.error('capa: falha ao trocar', erro);
      // A troca pode ter valido, e só a resposta do banco se perdeu. Sem saber, os arquivos ficam: uma sobra não aparece
      // para ninguém, e uma capa sem arquivo aparece.
      const vale = await capaUsa(c.env.DB, viagemId, chaves).catch(() => null);
      if (vale === false) await apagar(kv, chaves);
      if (!vale) return recusar(c, 'falha_ao_guardar');
      // Valeu: a de antes era `anterior`, a mesma lida no começo.
      troca = { trocou: true, antes: situacao ?? undefined };
    }
    if (!troca.trocou) {
      await apagar(kv, chaves);
      const motivo = porQueNaoTroca(troca.antes, capaId, dados.anterior) ?? 'falha_ao_guardar';
      // Dois envios iguais ao mesmo tempo: o outro gravou.
      return motivo === 'repetida' ? c.json({ ok: true }) : recusar(c, motivo);
    }
    const antigas = chavesDa(troca.antes);
    if (antigas.length > 0) depois(c, apagar(kv, antigas));
    return c.json({ ok: true });
  });

  const enviarImagem = async (c: C, tema: TemaDaCapa) => {
    const chave = await chaveDaImagem(c.env.DB, ...ids(c), c.req.param('capaId')!, tema);
    if (chave === null) return recusar(c, 'nao_encontrado');
    // Linha no banco sem o arquivo no KV: ainda não chegou a este local, ou se perdeu.
    const corpo = await ler(c.env.ANEXOS, chave);
    if (!corpo) return c.json({ erro: 'capa_indisponivel' }, 503);
    return new Response(corpo, {
      headers: {
        'content-type': 'image/webp',
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
      },
    });
  };
  rotas.get('/:id/capa/:capaId/claro', (c) => enviarImagem(c, 'claro'));
  rotas.get('/:id/capa/:capaId/escuro', (c) => enviarImagem(c, 'escuro'));

  rotas.delete('/:id/capa/:capaId', async (c) => {
    const resultado = await removerCapa(c.env.DB, ...ids(c), c.req.param('capaId'));
    if (typeof resultado === 'string') return recusar(c, resultado);
    depois(c, apagar(c.env.ANEXOS, resultado.chaves));
    return c.body(null, 204);
  });
}
