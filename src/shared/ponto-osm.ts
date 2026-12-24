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

/** Um resultado da busca pelo endereço. */
export interface CandidatoEndereco {
  /** `result_type` igual a `building` ou `amenity`. */
  edificio: boolean;
  /** `housenumber`, que pode ser uma faixa (`49-51`). */
  numero: string | null;
  /** `street`. */
  rua: string | null;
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

/** Um resultado da busca pelo nome em volta do ponto. */
export interface NoRaio {
  /** `name` e todos de `other_names`. */
  nomes: string[];
  /** `result_type` igual a `amenity`. */
  estabelecimento: boolean;
  /** `place_id`, que abre a ficha do lugar. */
  id: string;
}

const CEP_IRLANDA = '[A-Z]\\d[\\dW] ?[A-Z\\d]{4}';
const CEP = [
  '[A-Z]{1,2}\\d[A-Z\\d]? \\d[A-Z]{2}', // Reino Unido
  '\\d{5}-\\d{3}', // Brasil
  '\\d{4}-\\d{3}', // Portugal
  '\\d{5}',
  '\\d{4} ?[A-Z]{2}', // Holanda
  CEP_IRLANDA,
  '\\d{3} \\d{2}', // Suécia, Tchéquia e Grécia
  '\\d{2}-\\d{3}', // Polônia
].join('|');
const TEM_CEP = new RegExp(`\\b(?:${CEP})\\b`);
const SO_CEP = new RegExp(`^(?:${CEP})$`);
const E_DA_IRLANDA = new RegExp(`^${CEP_IRLANDA}$`);
/**
 * Bélgica, Áustria, Suíça e Luxemburgo: "1234 Cidade" ou "L-1234 Cidade", em que o código é `1234`. Em outro lugar do
 * texto, 4 dígitos podem ser outra coisa.
 */
const CEP_DE_4 = /^(?:L-)?(\d{4})(?= [^\d\s])/;

/** O texto sem o código, e sem a vírgula e os espaços que sobram. */
const semCodigo = (texto: string, codigo: string) =>
  texto
    .split(',')
    .map((parte) => parte.replace(codigo, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(', ');

/** O texto com uma vírgula no lugar da última vez em que o trecho aparece. */
function semUltimo(texto: string, trecho: string): string {
  const i = texto.lastIndexOf(trecho);
  return i < 0 ? texto : `${texto.slice(0, i)} , ${texto.slice(i + trecho.length)}`;
}

/**
 * Nome, cidade, CEP e endereço do texto do Compartilhar: "Nome, rua, cidade com CEP, país". O endereço leva o país e só
 * vem quando há CEP e outro número, que pode ser o da rua. O código da Irlanda ("D02 X123") só vem em `cep`: no texto
 * buscado, ele leva a uma cidade de mesmo nome em outro país.
 */
export function partesDoTexto(lugarMaps: string): {
  nome: string;
  cidade: string;
  cep: string | null;
  endereco: string | null;
} {
  const [nome = '', ...resto] = lugarMaps
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const endereco = resto.join(', ');
  // O último é o país.
  if (resto.length > 1) resto.pop();
  const ultimo = resto.at(-1) ?? '';
  const cidade = SO_CEP.test(ultimo) ? resto.slice(-2).join(' ') : ultimo;
  const cep = TEM_CEP.exec(cidade)?.[0] ?? CEP_DE_4.exec(cidade)?.[1] ?? null;
  // Só o CEP da cidade sai: em "Rue Exemplo 1000, 1000 Cidade", o primeiro é o número da rua.
  const temNumero = cep !== null && /\d/.test(semUltimo(resto.join(', '), cep));
  const paraBuscar = (texto: string) => (cep && E_DA_IRLANDA.test(cep) ? semCodigo(texto, cep) : texto);
  return { nome, cidade: paraBuscar(cidade), cep, endereco: temNumero ? paraBuscar(endereco) : null };
}

/** Sem acento, maiúscula nem pontuação, com um espaço entre as palavras. */
const normal = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * O CEP para comparar: sem espaço, hífen nem maiúscula. "L-1234" (Luxemburgo) é o mesmo que "1234", como em `CEP_DE_4`;
 * em qualquer outro código, as letras contam.
 */
const cepJunto = (cep: string) => normal(cep.trim().replace(/^L-(?=\d{4}$)/i, '')).replaceAll(' ', '');

const normais = (nomes: string[]) => nomes.map(normal).filter(Boolean);

/** Todas as palavras de um dos nomes estão no nome pedido. */
const contido = (nomes: string[], palavras: Set<string>) =>
  nomes.some((n) => n.split(' ').every((palavra) => palavras.has(palavra)));

/** Sozinha, não diz qual é o lugar: "Torre" não é a "Torre de Londres". */
const GENERICAS = new Set(
  (
    'torre museu hotel cafe restaurante igreja catedral parque jardim mercado loja bar casa palacio basilica estacao ' +
    'ponte praca galeria livraria tower museum park garden market church house palace station bridge square gallery ' +
    'bookshop cathedral restaurant shop the'
  ).split(' '),
);

/**
 * Um dos nomes, inteiro, é o começo do pedido: "Dishoom" em "Dishoom Covent Garden", mas não "Museu Britânico" em "Café
 * do Museu Britânico".
 */
const comecaCom = (pedido: string, nomes: string[]) =>
  nomes.some((n) => !GENERICAS.has(n) && pedido.startsWith(`${n} `));

/** O primeiro com um dos nomes igual a um dos `pedidos` e, sem nenhum, o primeiro cujo nome é o começo de um deles. */
function escolherPeloNome<T extends { nomes: string[] }>(pedidos: string[], achados: T[]): T | null {
  const inteiros = normais(pedidos);
  let comeco: T | null = null;
  for (const achado of achados) {
    const dele = normais(achado.nomes);
    if (dele.some((n) => inteiros.includes(n))) return achado;
    if (!comeco && inteiros.some((p) => comecaCom(p, dele))) comeco = achado;
  }
  return comeco;
}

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

/** Estabelecimento que se visita: serve antes de uma rua ou parada com o mesmo nome. */
const eLugar = (c: Candidato) => c.estabelecimento && !VIA_OU_LIMITE.test(c.categoria);

const REPETIDO_M = 150;
const METROS_POR_GRAU = 111_195;

/** A até 150 m, dois de nome igual são o mesmo lugar, cadastrado mais de uma vez. */
const perto = (a: Candidato, b: Candidato) =>
  Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * METROS_POR_GRAU <= REPETIDO_M;

/**
 * O candidato que é o lugar pedido, ou null. Entre os que servem, vale a ordem recebida; sem CEP no texto, o nome igual
 * vem antes do que é só o começo do pedido. Vários com o nome igual, sem contar os repetidos, são filiais de uma rede:
 * só serve a do CEP pedido, se for uma só. Rua, parada ou prédio de nome igual a um estabelecimento não é filial, a não
 * ser que só ele tenha o CEP pedido. Com `enderecoRecusado` (a busca pelo endereço não achou o prédio), o de outro CEP
 * só serve se for o único com o nome igual, e, havendo um estabelecimento de nome igual, outro lugar do mesmo CEP não
 * serve.
 */
export function escolherCandidato(
  nome: string,
  cep: string | null,
  candidatos: Candidato[],
  enderecoRecusado = false,
): Candidato | null {
  const pedido = normal(nome);
  const palavras = new Set(pedido.split(' '));
  const grupo = GRUPO_DO_COMECO.get(pedido.split(' ')[0]!);
  const cepPedido = cep && cepJunto(cep);
  const cepDe4 = !!cepPedido && /^\d{4}$/.test(cepPedido);
  const temCepPedido = (c: Candidato) => !!cepPedido && !!c.cep && cepJunto(c.cep) === cepPedido;
  const temNomeIgual = (c: Candidato) => normais(c.nomes).includes(pedido);
  const comNomeIgual = candidatos.filter(temNomeIgual);
  const lugaresIguais = comNomeIgual.filter(eLugar);
  const temLugarNoCep = lugaresIguais.some(temCepPedido);
  const iguais = lugaresIguais.length
    ? comNomeIgual.filter((c) => eLugar(c) || (!temLugarNoCep && temCepPedido(c)))
    : comNomeIgual;
  const unico = iguais.every((c) => perto(iguais[0]!, c));
  let servem = candidatos;
  if (!unico) {
    const doCep = iguais.filter(temCepPedido);
    if (!doCep.length || !doCep.every((c) => perto(doCep[0]!, c))) return null;
    servem = doCep;
  } else if (enderecoRecusado && lugaresIguais.length) {
    servem = iguais;
  }
  let comeco: Candidato | null = null;
  let reserva: Candidato | null = null;
  for (const c of servem) {
    const nomes = normais(c.nomes);
    const igual = nomes.includes(pedido);
    const cepDele = c.cep && cepJunto(c.cep);
    const mesmoCep = temCepPedido(c);
    if (enderecoRecusado && !mesmoCep && !(igual && unico)) continue;
    if (!eLugar(c)) {
      // Um CEP sozinho nunca serve, nem quando o nome pedido é o próprio CEP.
      if (igual && cepJunto(nome) !== cepDele) reserva ??= c;
      continue;
    }
    if (igual) return c;
    // "Galerias" está em "Galerias Exemplo", mas pode ser de outro país: o CEP também tem de bater.
    if (contido(nomes, palavras) && mesmoCep) return c;
    if (!cepPedido && comecaCom(pedido, nomes)) comeco ??= c;
    // Só o CEP bate: um museu não serve para um jardim, e um CEP de 4 dígitos ("1000") cobre um centro inteiro.
    if (mesmoCep && !cepDe4 && (!grupo || combina(c.categoria, grupo))) return c;
  }
  return comeco ?? reserva;
}

/** Os números do texto como intervalos: `49-51` é [49, 51], `12A` é [12, 12]. */
function intervalos(texto: string): [number, number][] {
  return [...texto.matchAll(/(\d+)(?:\p{L}?\s*[-–]\s*(\d+))?/gu)].flatMap(([, a, b]): [number, number][] => {
    const de = Number(a);
    const ate = Number(b ?? a);
    // "100 - 3º andar" não é uma faixa: são dois números.
    return de <= ate ? [[de, ate]] : [de, ate].map((n) => [n, n]);
  });
}

/** Não dizem qual é a rua: o tipo dela, abreviado ou não, artigos e pontos cardeais, em várias línguas. */
const GENERICAS_DE_RUA = new Set(
  (
    'rua r avenida av avenue ave rue street st road rd lane ln boulevard bd blvd bvd place pl praca pc plaza piazza p ' +
    'via viale corso c calle cl carrer paseo quai square sq strasse str platz weg allee straat plein gracht largo lg ' +
    'travessa tv de da do das dos du des del della delle di la le les el los las the of e y et a o l d s n north south ' +
    'east west'
  ).split(' '),
);

/** Como `normal`, com o `ß` escrito `ss`: "Straße" e "Strasse" são a mesma palavra. */
const palavrasDaRua = (texto: string) => normal(texto).replaceAll('ß', 'ss').split(' ');

/** Uma está dentro da outra, as duas com 5 letras ou mais: "Exemplostr" e "Exemplostrasse". */
const umaNaOutra = (a: string, b: string) => a.length >= 5 && b.length >= 5 && (a.includes(b) || b.includes(a));

/**
 * Todas as palavras da rua devolvida estão no endereço pedido, sem contar as genéricas nem as de uma letra. Sem rua na
 * resposta, ou só com palavras genéricas, não há o que comparar.
 */
function mesmaRua(endereco: string, rua: string | null): boolean {
  if (!rua) return true;
  const pedidas = palavrasDaRua(endereco);
  return palavrasDaRua(rua)
    .filter((palavra) => palavra.length > 1 && !GENERICAS_DE_RUA.has(palavra))
    .every((palavra) => pedidas.some((pedida) => pedida === palavra || umaNaOutra(palavra, pedida)));
}

/** O candidato que é o prédio do endereço pedido, com o mesmo CEP, a mesma rua e um número em comum, ou null. */
export function escolherEndereco(
  endereco: string,
  cep: string | null,
  candidatos: CandidatoEndereco[],
): CandidatoEndereco | null {
  const cepPedido = cep && cepJunto(cep);
  if (!cepPedido) return null;
  // O CEP, que é o último, sai do texto para não valer como número da rua.
  const cepNoTexto = [...endereco.matchAll(new RegExp([...cepPedido].join('[\\s-]*'), 'gi'))].at(-1)?.[0];
  const pedidos = intervalos(cepNoTexto ? semUltimo(endereco, cepNoTexto) : endereco);
  const emComum = (numero: string) =>
    intervalos(numero).some(([de, ate]) => pedidos.some(([outroDe, outroAte]) => de <= outroAte && outroDe <= ate));
  return (
    candidatos.find(
      (c) =>
        c.edificio &&
        c.numero !== null &&
        c.cep !== null &&
        cepJunto(c.cep) === cepPedido &&
        emComum(c.numero) &&
        mesmaRua(endereco, c.rua),
    ) ?? null
  );
}

/** O vizinho que é o lugar, para saber o tipo dele. Só conta vizinho com tipo. */
export function escolherVizinho(nomes: string[], vizinhos: Vizinho[]): Vizinho | null {
  return escolherPeloNome(
    nomes,
    vizinhos.filter((v) => tipoDoLugar(v.marcas)),
  );
}

/** O resultado em volta do ponto que é o lugar, ou null. Só conta estabelecimento. */
export function escolherNoRaio(nome: string, candidatos: NoRaio[]): NoRaio | null {
  return escolherPeloNome(
    [nome],
    candidatos.filter((c) => c.estabelecimento),
  );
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
