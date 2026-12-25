// Ponto aproximado, tipo e horário dos lugares, e ponto das reservas, pela Geoapify (F10, PRs 3 e 4). Roda depois da resposta de quem
// leu a lista e nunca a muda; o que falta ou falha fica para uma leitura seguinte. Cada leitura faz uma etapa de um item
// só, porque o plano grátis dá 10 ms de CPU por pedido, e cada ida ao banco e à Geoapify gasta um pouco.
// A chave vai no endereço do pedido: nem ele nem o erro do `fetch` entram em log, resposta ou exceção.
import { HORARIO_MAX } from '../shared/horario';
import {
  escolherCandidato,
  escolherEndereco,
  escolherNoRaio,
  escolherVizinho,
  partesDoTexto,
  tipoDoLugar,
  type Candidato,
  type CandidatoEndereco,
  type NoRaio,
  type Vizinho,
} from '../shared/ponto-osm';
import { lerLinkDoMaps, type Ponto } from '../shared/rota-maps';
import { AGORA } from './convite';
import { comando } from './reservas';
import { primeira } from './viagens';

const TENTATIVAS_MAX = 5;
const ENTRE_TENTATIVAS_MS = 60 * 60 * 1000;
/** Idade em que a ficha é renovada e, depois de 5 falhas, a espera até a tentativa seguinte. */
const FICHA_MS = 30 * 24 * 60 * 60 * 1000;
/** Quanto a vez reserva a fila do ambiente. Cabe o pior caso: três pedidos de 8 s. Com resultado, ela é solta antes. */
const TRAVA_MS = 25_000;
/** Entre o resultado gravado e a vez seguinte. */
const PAUSA_MS = 500;
const ESPERA_MS = 8_000;
/** Entre o começo de dois pedidos: 0,5 s e uma folga para o relógio. O plano grátis aceita 5 por segundo. */
const INTERVALO_MS = 550;

const RAIO_M = 150;
const VIZINHOS_MAX = 20;
const CATEGORIAS = 'tourism,entertainment,catering,commercial,accommodation,leisure,heritage,religion';

/** O relógio da fila. Só os testes trocam o de verdade, para não esperar os intervalos. */
export interface Relogio {
  /** Em ms. */
  agora: () => number;
  esperar: (ms: number) => Promise<void>;
  /** O mesmo instante, como expressão em SQL. */
  sql: () => string;
}

const DE_VERDADE: Relogio = {
  agora: () => Date.now(),
  esperar: (ms) => new Promise((pronto) => setTimeout(pronto, ms)),
  // O do banco: igual para todos os Workers que disputam a fila.
  sql: () => AGORA,
};

interface Item {
  tabela: 'lugar' | 'reserva';
  id: string;
  mapsLink: string;
  mapsLugar: string | null;
  /** O pino do link. */
  lat: number | null;
  lng: number | null;
  /** O ponto achado numa vez anterior. */
  osmLat: number | null;
  osmLng: number | null;
}

/** O que uma etapa achou; null: nada serviu. `falhou`: o item continua pendente. */
type Resultado<T> = T | null | 'falhou';

const falta = (agora: string) => `osm_estado IS NULL AND osm_tentativas < ${TENTATIVAS_MAX}
  AND (osm_em IS NULL OR osm_em < ${agora} - ${ENTRE_TENTATIVAS_MS})`;
/** O próximo a buscar na viagem ?1: os lugares e depois as reservas, cada um na ordem da sua lista. */
const proximo = (agora: string) => `SELECT tabela, id, mapsLink, mapsLugar, lat, lng, osmLat, osmLng FROM (
    SELECT 'lugar' AS tabela, id, maps_link AS mapsLink, maps_lugar AS mapsLugar, lat, lng, osm_lat AS osmLat,
      osm_lng AS osmLng, criado_em AS ordem, 0 AS comHora
    FROM lugar WHERE viagem_id = ?1 AND ${falta(agora)}
    UNION ALL
    SELECT 'reserva', id, maps_link, maps_lugar, NULL, NULL, osm_lat, osm_lng, inicio_utc, length(inicio_local) > 10
    FROM reserva WHERE viagem_id = ?1 AND maps_lugar IS NOT NULL AND ${falta(agora)}
  ) ORDER BY tabela, ordem, comHora, id LIMIT 1`;

/** Um lugar com referência no OpenStreetMap, para pedir a ficha dela. */
interface ItemDaFicha {
  id: string;
  /** `osm_ref` (`W123`). */
  ref: string;
  /** Quando veio a ficha gravada; null: nunca. */
  fichaEm: number | null;
}

const fichaPodeTentar = (agora: string) => `(ficha_tentou_em IS NULL
  OR ficha_tentou_em < ${agora} - CASE WHEN ficha_tentativas < ${TENTATIVAS_MAX} THEN ${ENTRE_TENTATIVAS_MS} ELSE ${FICHA_MS} END)`;
/**
 * A próxima ficha a pedir na viagem ?1: as que faltam, na ordem da lista (o nulo vem antes), e depois as vencidas, da mais
 * velha à mais nova, enquanto a viagem não terminou.
 */
const proximaFicha = (agora: string) => `SELECT id, osm_ref AS ref, ficha_em AS fichaEm FROM lugar
  WHERE viagem_id = ?1 AND osm_ref IS NOT NULL AND ${fichaPodeTentar(agora)}
    AND (ficha_em IS NULL OR (ficha_em < ${agora} - ${FICHA_MS} AND EXISTS (
      SELECT 1 FROM viagem WHERE id = ?1 AND data_fim >= date(${agora} / 1000, 'unixepoch'))))
  ORDER BY ficha_em, criado_em, id LIMIT 1`;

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

const nomesDe = (r: Objeto) => [r.name, ...Object.values(objeto(r.other_names))].map(texto).filter(Boolean);

export function lerCandidatos(resultados: Objeto[]): Candidato[] {
  return resultados.flatMap((r) => {
    const ponto = lerPonto(r);
    if (!ponto || r.result_type === 'postcode') return [];
    return {
      nomes: nomesDe(r),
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
      rua: texto(r.street) || null,
      cep: texto(r.postcode) || null,
      ...ponto,
    };
  });
}

function lerNoRaio(resultados: Objeto[]): NoRaio[] {
  return resultados.flatMap((r) => {
    const id = texto(r.place_id);
    return id ? { nomes: nomesDe(r), estabelecimento: r.result_type === 'amenity', id } : [];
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

/** Um pedido, com 8 s no máximo, contando a leitura do corpo. null em qualquer falha. */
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
function consultas(base: string, chave: string, fim: number, { agora, esperar }: Relogio): Consulta {
  let anterior = 0;
  return async (caminho, parametros) => {
    const resta = anterior + INTERVALO_MS - agora();
    if (resta > 0) await esperar(resta);
    anterior = agora();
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

/** Etapa do ponto, em até dois pedidos: pelo endereço e, se ele não serve, pelo nome. */
async function buscarPonto(item: Item, nome: string, consultar: Consulta): Promise<Resultado<Ponto>> {
  const { cidade, cep, endereco } = partesDoTexto(item.mapsLugar ?? '');
  // O endereço primeiro: o nome de uma rede acha outra filial.
  if (endereco) {
    const resultados = await consultar('/v1/geocode/search', { text: endereco, limit: '1', format: 'json' });
    if (!resultados) return 'falhou';
    const predio = escolherEndereco(endereco, cep, lerCandidatosEndereco(resultados));
    if (predio) return { lat: predio.lat, lng: predio.lng };
  }
  const resultados = await consultar('/v1/geocode/search', {
    text: cidade ? `${nome}, ${cidade}` : nome,
    limit: '5',
    format: 'json',
  });
  if (!resultados) return 'falhou';
  const candidato = escolherCandidato(nome, cep, lerCandidatos(resultados), endereco !== null);
  return candidato && { lat: candidato.lat, lng: candidato.lng };
}

/**
 * Etapa do tipo, em até três pedidos: o nome em volta do ponto, a ficha do achado e, sem tipo, os vizinhos. Se nenhum
 * vizinho serve, fica a ficha sem tipo, pela referência dela.
 */
async function buscarTipo({ lat, lng }: Ponto, nome: string, consultar: Consulta): Promise<Resultado<Vizinho>> {
  const filter = `circle:${lng},${lat},${RAIO_M}`;
  const noRaio = await consultar('/v1/geocode/search', { text: nome, filter, limit: '5', format: 'json' });
  if (!noRaio) return 'falhou';
  const achado = escolherNoRaio(nome, lerNoRaio(noRaio));
  let ficha: Vizinho | null = null;
  if (achado) {
    const fichas = await consultar('/v2/place-details', { id: achado.id, features: 'details' });
    if (!fichas) return 'falhou';
    ficha = lerVizinhos(fichas)[0] ?? null;
    if (ficha && tipoDoLugar(ficha.marcas)) return ficha;
  }
  const vizinhos = await consultar('/v2/places', {
    categories: CATEGORIAS,
    filter,
    bias: `proximity:${lng},${lat}`,
    limit: String(VIZINHOS_MAX),
  });
  if (!vizinhos) return 'falhou';
  return escolherVizinho([nome], lerVizinhos(vizinhos)) ?? ficha;
}

/** O horário nas marcas; null se não há, ou se é longo demais: cortado, diria outra coisa. */
function horarioDas(marcas: Record<string, string>): string | null {
  const horario = texto(marcas.opening_hours);
  return horario && horario.length <= HORARIO_MAX ? horario : null;
}

/** Etapa da ficha, num pedido. Resposta vazia ou de outra referência é falha: não diz nada deste lugar. */
async function buscarFicha(ref: string, consultar: Consulta): Promise<Vizinho | 'falhou'> {
  const fichas = await consultar('/v2/place-details', {
    osm_id: ref.slice(1),
    osm_type: ref.charAt(0).toLowerCase(),
    features: 'details',
  });
  return (fichas && lerVizinhos(fichas).find((f) => f.ref === ref)) ?? 'falhou';
}

/**
 * O item ainda existe e está como foi lido: o mesmo link, sem resultado e na mesma etapa. Se o link mudou no meio, o que
 * se achou é de outro lugar; se outra vez já gravou o ponto, a atrasada não grava `nao_achou` por cima. ?1 id, ?2 link.
 */
const mesmoItem = ({ osmLat }: Item) =>
  `id = ?1 AND maps_link = ?2 AND osm_estado IS NULL AND osm_lat IS ${osmLat === null ? '' : 'NOT '}NULL`;

const filaLivre = (agora: string) => `EXISTS (SELECT 1 FROM busca_osm WHERE id = 1 AND ate <= ${agora})`;

/**
 * Pega a fila do ambiente e conta a tentativa, antes do pedido: assim ela vale mesmo que o Worker pare no meio.
 * `tentativa` é o UPDATE que a conta, só se o item está como foi lido e com `FILA_LIVRE`.
 * Devolve até quando a fila é desta vez; null: a fila é de outro, ou o item saiu, mudou ou andou desde que foi lido, e
 * ela continua livre.
 */
async function comecar(db: D1Database, tentativa: D1PreparedStatement, agora: string): Promise<number | null> {
  // Nesta ordem, na mesma transação: a tentativa só conta com a fila livre, e a fila só é tomada se ela contou.
  const [, trava] = await db.batch([
    tentativa,
    comando(
      db,
      `UPDATE busca_osm SET ate = ${agora} + ${TRAVA_MS} WHERE id = 1 AND ate <= ${agora} AND changes() > 0
       RETURNING ate`,
      [],
    ),
  ]);
  return primeira<{ ate: number }>(trava)?.ate ?? null;
}

/**
 * Grava `sets`, com `valores` a partir de ?3. Nunca muda `atualizado_em`: na reserva ele é a versão, e a edição aberta
 * de alguém seria recusada.
 */
const gravacao = (db: D1Database, item: Item, sets: string, valores: unknown[] = []) =>
  comando(db, `UPDATE ${item.tabela} SET ${sets} WHERE ${mesmoItem(item)}`, [item.id, item.mapsLink, ...valores]);

const tentativaDoItem = (db: D1Database, item: Item, agora: string) =>
  comando(
    db,
    `UPDATE ${item.tabela} SET osm_em = ${agora}, osm_tentativas = osm_tentativas + 1
     WHERE ${mesmoItem(item)} AND ${falta(agora)} AND ${filaLivre(agora)}`,
    [item.id, item.mapsLink],
  );

/** O lugar tem a mesma referência, e nenhuma outra vez trouxe a ficha. ?1 id, ?2 referência, ?3 a ficha que ele tinha. */
const MESMA_FICHA = 'id = ?1 AND osm_ref = ?2 AND ficha_em IS ?3';

const tentativaDaFicha = (db: D1Database, { id, ref, fichaEm }: ItemDaFicha, agora: string) =>
  comando(
    db,
    `UPDATE lugar SET ficha_tentou_em = ${agora}, ficha_tentativas = ficha_tentativas + 1
     WHERE ${MESMA_FICHA} AND ${fichaPodeTentar(agora)} AND ${filaLivre(agora)}`,
    [id, ref, fichaEm],
  );

/** Solta a fila para a leitura seguinte. Se a vez atrasou e a fila já é de outra, `ate` é outro e nada muda. */
const soltura = (db: D1Database, ate: number, agora: string) =>
  comando(db, `UPDATE busca_osm SET ate = ${agora} + ${PAUSA_MS} WHERE id = 1 AND ate = ?1`, [ate]);

// ---- A vez ----

interface Vez {
  db: D1Database;
  servico: { base: string; chave: string };
  relogio: Relogio;
}

/**
 * Pega a fila com `tentativa`. null: a vez não começou. Numa falha nada é gravado, e a fila vence sozinha: serve de
 * pausa.
 */
async function pegarFila({ db, servico, relogio }: Vez, tentativa: D1PreparedStatement) {
  const inicio = relogio.agora();
  const ate = await comecar(db, tentativa, relogio.sql());
  if (ate === null) return null;
  return {
    consultar: consultas(servico.base, servico.chave, inicio + TRAVA_MS, relogio),
    gravar: (resultado: D1PreparedStatement) => db.batch([resultado, soltura(db, ate, relogio.sql())]),
  };
}

/** O ponto de um item, ou o tipo de um lugar que já tem ponto ou pino. */
async function etapaDoItem(vez: Vez, item: Item): Promise<void> {
  const { db, relogio } = vez;
  const nome = nomeDe(item);
  if (!nome) {
    // Sem pedido, não precisa da fila.
    await gravacao(db, item, `osm_estado = 'nao_achou'`).run();
    return;
  }
  const fila = await pegarFila(vez, tentativaDoItem(db, item, relogio.sql()));
  if (!fila) return;

  const temPino = item.lat !== null && item.lng !== null;
  const lat = temPino ? item.lat : item.osmLat;
  const lng = temPino ? item.lng : item.osmLng;
  if (item.tabela === 'reserva' || lat === null || lng === null) {
    const ponto = await buscarPonto(item, nome, fila.consultar);
    if (ponto === 'falhou') return;
    // O lugar com ponto continua pendente, sem tentativa gasta: a leitura seguinte busca o tipo.
    const depois =
      ponto && item.tabela === 'lugar'
        ? 'osm_em = NULL, osm_tentativas = 0'
        : `osm_estado = '${ponto ? 'achou' : 'nao_achou'}'`;
    await fila.gravar(gravacao(db, item, `osm_lat = ?3, osm_lng = ?4, ${depois}`, [ponto?.lat, ponto?.lng]));
    return;
  }
  const lugar = await buscarTipo({ lat, lng }, nome, fila.consultar);
  if (lugar === 'falhou') return;
  const tipo = lugar && tipoDoLugar(lugar.marcas);
  const ref = lugar?.ref || null;
  await fila.gravar(
    gravacao(
      db,
      item,
      // Com a referência, as marcas já são as da ficha: não falta pedi-la.
      `osm_estado = ?3, osm_tipo = ?4, osm_ref = ?5, osm_wikidata = ?6, horario = ?7,
       ficha_em = ${ref ? relogio.sql() : 'NULL'}`,
      [
        // Sem tipo, quem tem ponto achado fica com ele.
        tipo || !temPino ? 'achou' : 'nao_achou',
        tipo,
        ref,
        lugar?.wikidata,
        lugar && ref && horarioDas(lugar.marcas),
      ],
    ),
  );
}

/** O horário de um lugar já achado. Não lê nem muda o que as outras etapas gravaram. */
async function etapaDaFicha(vez: Vez, item: ItemDaFicha): Promise<void> {
  const { db, relogio } = vez;
  const fila = await pegarFila(vez, tentativaDaFicha(db, item, relogio.sql()));
  if (!fila) return;
  const ficha = await buscarFicha(item.ref, fila.consultar);
  if (ficha === 'falhou') return;
  await fila.gravar(
    comando(
      db,
      `UPDATE lugar SET horario = ?4, ficha_em = ${relogio.sql()}, ficha_tentativas = 0 WHERE ${MESMA_FICHA}`,
      [item.id, item.ref, item.fichaEm, horarioDas(ficha.marcas)],
    ),
  );
}

/**
 * Faz a próxima etapa do que falta na viagem: o ponto ou o tipo de um item e, sem nenhum pendente, a ficha de um lugar.
 * Uma fila só por ambiente: se outra busca está na vez dela, sai sem buscar. Nunca rejeita.
 */
export async function buscarPontos(env: Env, viagemId: string, relogio: Relogio = DE_VERDADE): Promise<void> {
  try {
    const servico = configuracao(env);
    if (!servico) return;
    const vez = { db: env.DB, servico, relogio };
    const item = await comando(vez.db, proximo(relogio.sql()), [viagemId]).first<Item>();
    if (item) return await etapaDoItem(vez, item);
    const ficha = await comando(vez.db, proximaFicha(relogio.sql()), [viagemId]).first<ItemDaFicha>();
    if (ficha) await etapaDaFicha(vez, ficha);
  } catch (erro) {
    // Só o nome do erro, sem a mensagem.
    console.error(`Busca de pontos interrompida: ${erro instanceof Error ? erro.name : 'erro'}.`);
  }
}
