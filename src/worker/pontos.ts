// Ponto aproximado e tipo dos lugares, e ponto das reservas, pela Geoapify (F10, PR 3). Roda depois da resposta de quem
// leu a lista e nunca a muda; o que falta ou falha fica para uma leitura seguinte.
// A chave vai no endereço do pedido: nem ele nem o erro do `fetch` entram em log, resposta ou exceção.
import {
  escolherCandidato,
  escolherEndereco,
  escolherVizinho,
  partesDoTexto,
  tipoDoLugar,
  type Candidato,
  type CandidatoEndereco,
  type TipoLugar,
  type Vizinho,
} from '../shared/ponto-osm';
import { lerLinkDoMaps, type Ponto } from '../shared/rota-maps';
import { AGORA } from './convite';
import { comando } from './reservas';
import { mudou } from './viagens';

const TENTATIVAS_MAX = 5;
const ENTRE_TENTATIVAS_MS = 60 * 60 * 1000;
/** Quanto a vez reserva a fila do ambiente. Cabe o pior caso: um item que começa aos 8 s e usa três pedidos de 5 s. */
const TRAVA_MS = 25_000;
const ITEM_NOVO_ATE_MS = 8_000;
const ESPERA_MS = 5_000;
/** Entre o começo de dois pedidos: 0,5 s e uma folga para o relógio. O plano grátis aceita 5 por segundo. */
const INTERVALO_MS = 550;
/** Mais do que cabe numa vez. */
const ITENS_POR_VEZ = 20;

const RAIO_M = 150;
const VIZINHOS_MAX = 40;
const CATEGORIAS = 'tourism,entertainment,catering,commercial,accommodation,leisure,heritage,religion';

interface Item {
  tabela: 'lugar' | 'reserva';
  id: string;
  mapsLink: string;
  mapsLugar: string | null;
  lat: number | null;
  lng: number | null;
}

interface Achado {
  /** Só de quem não tem pino. */
  ponto: Ponto | null;
  tipo: TipoLugar | null;
  ref: string | null;
  wikidata: string | null;
}

const FALTA = `osm_estado IS NULL AND osm_tentativas < ${TENTATIVAS_MAX}
  AND (osm_em IS NULL OR osm_em < ${AGORA} - ${ENTRE_TENTATIVAS_MS})`;
/** O que falta buscar na viagem ?1: os lugares e depois as reservas, cada um na ordem da sua lista. */
const PENDENTES = `SELECT tabela, id, mapsLink, mapsLugar, lat, lng FROM (
    SELECT 'lugar' AS tabela, id, maps_link AS mapsLink, maps_lugar AS mapsLugar, lat, lng, criado_em AS ordem,
      0 AS comHora
    FROM lugar WHERE viagem_id = ?1 AND ${FALTA}
    UNION ALL
    SELECT 'reserva', id, maps_link, maps_lugar, NULL, NULL, inicio_utc, length(inicio_local) > 10
    FROM reserva WHERE viagem_id = ?1 AND maps_lugar IS NOT NULL AND ${FALTA}
  ) ORDER BY tabela, ordem, comHora, id LIMIT ${ITENS_POR_VEZ}`;

// ---- Leitura das respostas ----

type Objeto = Record<string, unknown>;
const objeto = (v: unknown): Objeto => (typeof v === 'object' && v !== null ? (v as Objeto) : {});
const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Os resultados: `results` (busca com `format=json`) ou as `properties` de cada `features` (GeoJSON). null: ilegível. */
function lerResultados(corpo: string): Objeto[] | null {
  let json: Objeto;
  try {
    json = objeto(JSON.parse(corpo));
  } catch {
    return null;
  }
  if (Array.isArray(json.results)) return json.results.map(objeto);
  return Array.isArray(json.features) ? json.features.map((f) => objeto(objeto(f).properties)) : null;
}

function lerPonto({ lat, lon: lng }: Objeto): Ponto | null {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

export function lerCandidatos(resultados: Objeto[]): Candidato[] {
  return resultados.flatMap((r) => {
    const ponto = lerPonto(r);
    if (!ponto || r.result_type === 'postcode') return [];
    return {
      nomes: [r.name, ...Object.values(objeto(r.other_names))].map(texto).filter(Boolean),
      estabelecimento: r.result_type === 'amenity',
      categoria: texto(r.category),
      cep: texto(r.postcode) || null,
      ...ponto,
    };
  });
}

function lerCandidatosEndereco(resultados: Objeto[]): CandidatoEndereco[] {
  return resultados.flatMap((r) => {
    const ponto = lerPonto(r);
    if (!ponto) return [];
    return {
      edificio: r.result_type === 'building' || r.result_type === 'amenity',
      numero: texto(r.housenumber) || null,
      cep: texto(r.postcode) || null,
      ...ponto,
    };
  });
}

/** `name`, `alt_name`, `official_name`, `short_name` e os nomes por idioma (`name:pt`), e não `name:etymology`. */
const CHAVE_DE_NOME = /^(?:(?:alt_|official_|short_)?name|name:[a-z]{2,3}(?:[-_]\w+)*)$/;

export function lerVizinhos(resultados: Objeto[]): Vizinho[] {
  return resultados.map((r) => {
    const marcas: Record<string, string> = {};
    const nomes: string[] = [];
    for (const [chave, valor] of Object.entries(objeto(objeto(r.datasource).raw))) {
      if (typeof valor !== 'string' && typeof valor !== 'number') continue;
      marcas[chave] = String(valor);
      if (CHAVE_DE_NOME.test(chave)) nomes.push(marcas[chave]);
    }
    const letra = /^[nwr]/i.exec(marcas.osm_type ?? '')?.[0].toUpperCase();
    // Há bases do OpenStreetMap que guardam a relação com o número negativo.
    const numero = /^-?(\d+)$/.exec(marcas.osm_id ?? '')?.[1];
    return {
      nomes,
      marcas,
      ref: letra && numero ? letra + numero : '',
      wikidata: /^Q\d+/.exec(marcas.wikidata ?? '')?.[0] ?? null,
    };
  });
}

// ---- Pedidos ----

type Consulta = (caminho: string, parametros: Record<string, string>) => Promise<Objeto[] | null>;

/** Um pedido, com 5 s no máximo, contando a leitura do corpo. null em qualquer falha. */
async function pedir(endereco: string): Promise<Objeto[] | null> {
  const controle = new AbortController();
  let relogio: ReturnType<typeof setTimeout> | null = null;
  // O prazo vale mesmo que a resposta não atenda ao cancelamento.
  const prazo = new Promise<null>((fim) => {
    relogio = setTimeout(() => {
      controle.abort();
      fim(null);
    }, ESPERA_MS);
  });
  const pedido = async () => {
    try {
      const resposta = await fetch(endereco, { redirect: 'manual', signal: controle.signal });
      if (resposta.status === 200) return lerResultados(await resposta.text());
      void resposta.body?.cancel().catch(() => undefined);
      // Só o código: diz se a chave foi recusada (401) ou se a cota do dia acabou (429).
      console.warn(`Busca de pontos: a Geoapify respondeu ${resposta.status}.`);
      return null;
    } catch {
      return null;
    }
  };
  try {
    return await Promise.race([pedido(), prazo]);
  } finally {
    if (relogio !== null) clearTimeout(relogio);
  }
}

/** Os pedidos de uma vez, um depois do outro. Nenhum começa se puder passar de `fim`, quando a fila é de outro. */
function consultas(base: string, chave: string, fim: number): Consulta {
  let anterior = 0;
  return async (caminho, parametros) => {
    const falta = anterior + INTERVALO_MS - Date.now();
    if (falta > 0) await new Promise((pronto) => setTimeout(pronto, falta));
    anterior = Date.now();
    if (anterior + ESPERA_MS > fim) return null;
    return pedir(`${base}${caminho}?${new URLSearchParams({ ...parametros, lang: 'pt', apiKey: chave })}`);
  };
}

/** Endereço do serviço e chave; null sem um dos dois: a busca fica desligada. */
function configuracao(env: Env): { base: string; chave: string } | null {
  const { GEOAPIFY_URL: base, GEOAPIFY_KEY: chave } = env;
  return base && chave && URL.canParse(base) ? { base: base.replace(/\/+$/, ''), chave } : null;
}

// ---- Um item ----

/** O nome para buscar; vazio num pino solto, que não tem nome. Num lugar renomeado, é o do link. */
function nomeDe(item: Item): string {
  if (item.mapsLugar !== null) return partesDoTexto(item.mapsLugar).nome;
  const lido = lerLinkDoMaps(item.mapsLink);
  return 'nome' in lido ? (lido.nome ?? '') : '';
}

async function buscar(item: Item, nome: string, consultar: Consulta): Promise<Achado | 'nao_achou' | 'falhou'> {
  const nomes = [nome];
  const pino = item.lat !== null && item.lng !== null ? { lat: item.lat, lng: item.lng } : null;
  const { cidade, cep, endereco } = partesDoTexto(item.mapsLugar ?? '');
  let ponto = pino;
  // O endereço primeiro: o nome de uma rede acha outra filial. O nome do resultado, que é o do prédio, não conta.
  if (!ponto && endereco) {
    const resultados = await consultar('/v1/geocode/search', { text: endereco, limit: '1', format: 'json' });
    if (!resultados) return 'falhou';
    const predio = escolherEndereco(endereco, cep, lerCandidatosEndereco(resultados));
    if (predio) ponto = { lat: predio.lat, lng: predio.lng };
  }
  if (!ponto) {
    const resultados = await consultar('/v1/geocode/search', {
      text: cidade ? `${nome}, ${cidade}` : nome,
      limit: '5',
      format: 'json',
    });
    if (!resultados) return 'falhou';
    const candidato = escolherCandidato(nome, cep, lerCandidatos(resultados));
    if (!candidato) return 'nao_achou';
    ponto = { lat: candidato.lat, lng: candidato.lng };
    if (candidato.nomes[0]) nomes.push(candidato.nomes[0]);
  }
  let vizinho: Vizinho | null = null;
  if (item.tabela === 'lugar') {
    const resultados = await consultar('/v2/places', {
      categories: CATEGORIAS,
      filter: `circle:${ponto.lng},${ponto.lat},${RAIO_M}`,
      bias: `proximity:${ponto.lng},${ponto.lat}`,
      limit: String(VIZINHOS_MAX),
    });
    if (!resultados) return 'falhou';
    vizinho = escolherVizinho(nomes, lerVizinhos(resultados));
    if (pino && !vizinho) return 'nao_achou';
  }
  return {
    ponto: pino ? null : ponto,
    tipo: vizinho && tipoDoLugar(vizinho.marcas),
    ref: vizinho?.ref || null,
    wikidata: vizinho?.wikidata ?? null,
  };
}

/** O item ainda existe, com o mesmo link e sem resultado. Se o link mudou no meio, o que se achou é de outro lugar. */
const MESMO_ITEM = 'id = ?1 AND maps_link = ?2 AND osm_estado IS NULL';

/** Conta a tentativa antes do pedido: assim ela vale mesmo que o Worker pare no meio. false: o item mudou ou saiu. */
async function contarTentativa(db: D1Database, { tabela, id, mapsLink }: Item): Promise<boolean> {
  const sql = `UPDATE ${tabela} SET osm_em = ${AGORA}, osm_tentativas = osm_tentativas + 1 WHERE ${MESMO_ITEM}`;
  return mudou(await comando(db, sql, [id, mapsLink]).run());
}

/** Nunca muda `atualizado_em`: na reserva ele é a versão, e a edição aberta de alguém seria recusada. */
async function gravar(db: D1Database, { tabela, id, mapsLink }: Item, achado: Achado | null): Promise<void> {
  const tipo = tabela === 'lugar' ? ', osm_tipo = ?8' : '';
  await comando(
    db,
    `UPDATE ${tabela} SET osm_estado = ?3, osm_lat = ?4, osm_lng = ?5, osm_ref = ?6, osm_wikidata = ?7${tipo}
     WHERE ${MESMO_ITEM}`,
    [
      id,
      mapsLink,
      achado ? 'achou' : 'nao_achou',
      achado?.ponto?.lat,
      achado?.ponto?.lng,
      achado?.ref,
      achado?.wikidata,
      achado?.tipo,
    ],
  ).run();
}

// ---- A vez ----

/**
 * Busca o ponto e o tipo do que falta na viagem, alguns itens por vez. Uma fila só por ambiente: se outra busca está na
 * vez dela, sai sem buscar. Nunca rejeita.
 */
export async function buscarPontos(env: Env, viagemId: string): Promise<void> {
  try {
    const servico = configuracao(env);
    if (!servico) return;
    const db = env.DB;
    const pendentes = () => comando(db, PENDENTES, [viagemId]);
    if ((await pendentes().all()).results.length === 0) return;

    const inicio = Date.now();
    // Relidos junto com a trava: outra busca pode ter acabado entre a primeira leitura e aqui.
    const [trava, lidos] = await db.batch([
      comando(db, `UPDATE busca_osm SET ate = ${AGORA} + ${TRAVA_MS} WHERE id = 1 AND ate <= ${AGORA}`, []),
      pendentes(),
    ]);
    if (!mudou(trava)) return;

    const consultar = consultas(servico.base, servico.chave, inicio + TRAVA_MS);
    for (const item of lidos!.results as unknown as Item[]) {
      if (Date.now() - inicio > ITEM_NOVO_ATE_MS) return;
      const nome = nomeDe(item);
      if (!nome) {
        await gravar(db, item, null);
        continue;
      }
      if (!(await contarTentativa(db, item))) continue;
      const achado = await buscar(item, nome, consultar);
      if (achado === 'falhou') return;
      await gravar(db, item, achado === 'nao_achou' ? null : achado);
    }
  } catch (erro) {
    // Só o nome do erro, sem a mensagem.
    console.error(`Busca de pontos interrompida: ${erro instanceof Error ? erro.name : 'erro'}.`);
  }
}
