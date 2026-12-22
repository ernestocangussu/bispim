// Ponto aproximado e tipo do lugar (F10, PR 3): o que decide se uma resposta da Geoapify (dados do OpenStreetMap) é
// mesmo o lugar pedido. Funções puras; os pedidos ficam em src/worker/pontos.ts. Na dúvida, null: melhor sem ponto do
// que com o ponto errado.

export type TipoLugar = 'museu' | 'restaurante' | 'cafe' | 'loja' | 'hotel' | 'parque' | 'atracao';

/** Um resultado da busca pelo texto. */
export interface Candidato {
  /** `name` e todos de `other_names`. */
  nomes: string[];
  /** `result_type` igual a `amenity`. */
  estabelecimento: boolean;
  /** `category`, que pode vir vazia. */
  categoria: string;
  /** `postcode`. */
  cep: string | null;
  lat: number;
  lng: number;
}

/** Um lugar perto do ponto, com as marcas do OpenStreetMap. */
export interface Vizinho {
  nomes: string[];
  marcas: Record<string, string>;
  /** Tipo e número no OpenStreetMap (`W123`). */
  ref: string;
  wikidata: string | null;
}

// Reino Unido, Brasil, Portugal ou 5 dígitos.
const CEP = '[A-Z]{1,2}\\d[A-Z\\d]? \\d[A-Z]{2}|\\d{5}-\\d{3}|\\d{4}-\\d{3}|\\d{5}';
const TEM_CEP = new RegExp(`\\b(?:${CEP})\\b`);
const SO_CEP = new RegExp(`^(?:${CEP})$`);

/** Nome, cidade e CEP do texto do Compartilhar: "Nome, rua, cidade com CEP, país". */
export function partesDoTexto(lugarMaps: string): { nome: string; cidade: string; cep: string | null } {
  const [nome = '', ...resto] = lugarMaps
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  // O último é o país.
  if (resto.length > 1) resto.pop();
  const ultimo = resto.at(-1) ?? '';
  const cidade = SO_CEP.test(ultimo) ? resto.slice(-2).join(' ') : ultimo;
  return { nome, cidade, cep: TEM_CEP.exec(cidade)?.[0] ?? null };
}

/** Sem acento, maiúscula nem pontuação, com um espaço entre as palavras. */
const normal = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const normais = (nomes: string[]) => nomes.map(normal).filter(Boolean);

/** Todas as palavras de um dos nomes estão no nome pedido. */
const contido = (nomes: string[], palavras: Set<string>) =>
  nomes.some((n) => n.split(' ').every((palavra) => palavras.has(palavra)));

type Grupo = 'museu' | 'parque' | 'igreja';

/** Começo do nome que diz o que o lugar é, em português, inglês, francês, espanhol e italiano, sem acento. */
const COMECOS: Record<Grupo, string> = {
  museu: 'museu museum musee museo',
  parque:
    'jardim jardins garden gardens jardin jardines giardino giardini parque parques park parks parc parcs parco parchi',
  igreja: 'igreja church eglise iglesia chiesa catedral cathedral cathedrale cattedrale duomo basilica basilique',
};
const GRUPO_DO_COMECO = new Map(
  (Object.entries(COMECOS) as [Grupo, string][]).flatMap(([grupo, palavras]) =>
    palavras.split(' ').map((palavra) => [palavra, grupo] as const),
  ),
);

/** A categoria da Geoapify (`leisure.park.garden`) é deste grupo. */
const combina = (categoria: string, grupo: Grupo) =>
  grupo === 'museu'
    ? categoria.includes('museum')
    : grupo === 'parque'
      ? /^(?:leisure\.(?:park|garden)|national_park)(?:\.|$)/.test(categoria)
      : /worship|religion/.test(categoria);

/** Rua, transporte, limite, bairro ou cidade: não é um lugar que se visita. */
const VIA_OU_LIMITE =
  /^(?:highway|railway|public_transport|administrative|political|populated_place|postal_code)(?:\.|$)/;

/** O candidato que é o lugar pedido, ou null. Entre os que servem, vale a ordem recebida. */
export function escolherCandidato(nome: string, cep: string | null, candidatos: Candidato[]): Candidato | null {
  const pedido = normal(nome);
  const palavras = new Set(pedido.split(' '));
  const grupo = GRUPO_DO_COMECO.get(pedido.split(' ')[0]!);
  const semEspaco = (c: string) => normal(c).replaceAll(' ', '');
  const cepPedido = cep && semEspaco(cep);
  let reserva: Candidato | null = null;
  for (const c of candidatos) {
    const nomes = normais(c.nomes);
    const igual = nomes.includes(pedido);
    const cepDele = c.cep && semEspaco(c.cep);
    if (!c.estabelecimento || VIA_OU_LIMITE.test(c.categoria)) {
      // Um CEP sozinho nunca serve, nem quando o nome pedido é o próprio CEP.
      if (igual && pedido.replaceAll(' ', '') !== cepDele) reserva ??= c;
      continue;
    }
    if (igual) return c;
    const mesmoCep = !!cepPedido && cepPedido === cepDele;
    // "Galerias" está em "Galerias Exemplo", mas pode ser de outro país: com CEP no texto, ele também tem de bater.
    if (contido(nomes, palavras) && (mesmoCep || !cepPedido)) return c;
    // Só o CEP bate: um museu não serve para um jardim.
    if (mesmoCep && (!grupo || combina(c.categoria, grupo))) return c;
  }
  return reserva;
}

/**
 * O vizinho que é o lugar, para saber o tipo dele: o primeiro com um dos `nomes` e, sem nenhum, o primeiro cujas palavras
 * estão todas em `nomes[0]`, o pedido. Só conta vizinho com tipo.
 */
export function escolherVizinho(nomes: string[], vizinhos: Vizinho[]): Vizinho | null {
  const pedidos = normais(nomes);
  const palavras = new Set(normal(nomes[0] ?? '').split(' '));
  let parecido: Vizinho | null = null;
  for (const v of vizinhos) {
    if (!tipoDoLugar(v.marcas)) continue;
    const dele = normais(v.nomes);
    if (dele.some((n) => pedidos.includes(n))) return v;
    if (!parecido && contido(dele, palavras)) parecido = v;
  }
  return parecido;
}

/** Tipo pelas marcas do OpenStreetMap; com marcas de mais de um tipo, vale o primeiro desta ordem. */
export function tipoDoLugar(marcas: Record<string, string>): TipoLugar | null {
  // `cafe;bar`: vale o primeiro valor.
  const marca = (chave: string) => (marcas[chave] ?? '').split(';')[0]!.trim();
  const e = (chave: string, ...valores: string[]) => valores.includes(marca(chave));
  const tem = (chave: string) => !e(chave, '', 'no', 'vacant');
  if (e('tourism', 'museum', 'gallery')) return 'museu';
  // Antes do restaurante: um hotel com restaurante leva as duas marcas.
  if (e('tourism', 'hotel', 'hostel', 'guest_house', 'apartment')) return 'hotel';
  if (e('amenity', 'restaurant', 'fast_food', 'food_court', 'bar', 'pub')) return 'restaurante';
  if (e('amenity', 'cafe', 'ice_cream') || e('shop', 'pastry', 'bakery', 'coffee')) return 'cafe';
  if (tem('shop') || e('amenity', 'marketplace')) return 'loja';
  if (e('leisure', 'park', 'garden', 'nature_reserve')) return 'parque';
  if (
    e('tourism', 'attraction', 'viewpoint', 'artwork', 'aquarium', 'zoo') ||
    tem('historic') ||
    e('man_made', 'tower') ||
    e('amenity', 'place_of_worship', 'theatre') ||
    e('building', 'amphitheatre')
  ) {
    return 'atracao';
  }
  return null;
}
