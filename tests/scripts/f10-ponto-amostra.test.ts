import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  escolherCandidato,
  escolherEndereco,
  escolherNoRaio,
  escolherVizinho,
  partesDoTexto,
  tipoDoLugar,
} from '../../src/shared/ponto-osm';

// F10, PR 3, C28, C33 e C35: as funções puras contra a amostra gravada: 56 lugares públicos e 12 filiais de rede, escritos
// à mão. A ficha foi ligada à busca no raio pelo identificador do objeto no OpenStreetMap, que vem dentro do `place_id`.
// C39: mais 31 lugares públicos, em f10-geoapify-paises.jsonl.
// Dados: tests/scripts/dados/f10-geoapify.jsonl. © OpenStreetMap contributors, ODbL. Powered by Geoapify.
// O esperado vem do pino posto à mão, do que o lugar é e das regras da spec; nunca do que o código devolve.

interface Resultado {
  nomes: string[];
  result_type: string;
  category: string | null;
  postcode: string | null;
  housenumber?: string;
  lat: number;
  lon: number;
}
interface Amostra {
  texto: string;
  /** [lat, lng]; null nas filiais. */
  pino: [number, number] | null;
  busca: Resultado[];
  buscaEndereco: Resultado[] | null;
  /** Posições em `vizinhos`, do mais perto ao mais longe: 20 em volta do pino; em volta do endereço, só filiais e ibis. */
  perto: Record<'endereco' | 'pino', number[] | null>;
  vizinhos: Vizinhos;
  /** Etapa do tipo (P282), em volta do pino ou, nas filiais, do endereço: o nome no raio, a ficha e a reserva pedidas. */
  noRaio: { nomes: string[]; result_type: string; id: string }[];
  ficha: { id: string; ref: string | null; wikidata: string | null; marcas: Record<string, string> } | null;
  vizinhos20: Vizinhos | null;
}
type Vizinhos = [nomes: string[], marcas: Record<string, string>][];

const amostras = readFileSync('tests/scripts/dados/f10-geoapify.jsonl', 'utf8')
  .trim()
  .split('\n')
  .slice(1) // a primeira linha é o crédito
  .map((linha) => JSON.parse(linha) as Amostra);
const nomeDe = (a: Amostra) => a.texto.split(',')[0]!;
const lugares = amostras.filter((a) => a.pino);
const filiais = amostras.filter((a) => !a.pino);

// ---------- O esperado ----------
/** O que cada lugar é, pela tabela da spec. */
const TIPOS = {
  museu: [
    'Museu Britânico',
    'Museu do Louvre',
    'Museu de História Natural',
    'Museu de Orsay',
    'Museu do Amanhã',
    "Sir John Soane's Museum",
    'Tate Modern',
    'Museu Rodin',
    'Centro Pompidou',
    'Casa de Anne Frank',
  ],
  atracao: [
    'Torre de Londres',
    'Abadia de Westminster',
    'Torre Eiffel',
    'Catedral de Notre-Dame de Paris',
    'Torre de Belém',
    'Coliseu',
    'Catedral de São Paulo',
    'Arco do Triunfo',
    'Mosteiro dos Jerónimos',
    'Sagrada Família',
    'Ponte da Torre',
    'Palácio de Buckingham',
    'Sainte-Chapelle',
    'Panteão',
    'Basílica de Sacré-Cœur',
    'Castelo de São Jorge',
    'Elevador de Santa Justa',
    'Oceanário de Lisboa',
  ],
  loja: [
    'Borough Market',
    'Harrods',
    'Galerias Lafayette Haussmann',
    'Fortnum & Mason',
    'Shakespeare and Company',
    'Le Bon Marché Rive Gauche',
    'Livraria Bertrand',
    'Daunt Books Marylebone',
    'Merci',
  ],
  cafe: ['Café de Flore', 'Pastéis de Belém', 'Monmouth Coffee Company', 'Regency Café', 'Du Pain et des Idées'],
  restaurante: [
    'Dishoom Covent Garden',
    'Padella',
    'Time Out Market Lisboa',
    'Bao Soho',
    'Flat Iron Covent Garden',
    'Bouillon Chartier',
    "L'As du Fallafel",
    'Cervejaria Ramiro',
  ],
  hotel: [
    'The Savoy',
    'The Ritz London',
    'Hôtel Lutetia',
    'Premier Inn London County Hall',
    'ibis Paris Montmartre 18ème',
  ],
  parque: ['Jardim de Luxemburgo'],
};
const tipoCerto = (nome: string) => Object.entries(TIPOS).find(([, nomes]) => nomes.includes(nome))?.[0];

/** Sem número fora do CEP. */
const SEM_ENDERECO = [
  'Museu Britânico',
  'Torre de Londres',
  'Abadia de Westminster',
  'Borough Market',
  'Museu do Louvre',
  'Torre Eiffel',
  'Jardim de Luxemburgo',
  'Torre de Belém',
  'The Savoy',
  'Museu de História Natural',
  'Catedral de São Paulo',
  'Museu de Orsay',
  'Arco do Triunfo',
  'Tate Modern',
  'Ponte da Torre',
  'Palácio de Buckingham',
  'Premier Inn London County Hall',
  'Panteão',
  'Centro Pompidou',
  'Castelo de São Jorge',
  'Elevador de Santa Justa',
  'Oceanário de Lisboa',
];
/**
 * F12 (P291): o CEP está escrito também na rua, e lá conta como número. A amostra foi gravada antes disso e não tem a
 * resposta do endereço: aqui, a busca segue pelo nome, como num endereço recusado.
 */
const SEM_RESPOSTA_DO_ENDERECO = ['Mosteiro dos Jerónimos'];
/** O serviço respondeu com outro CEP: a busca segue pelo nome. */
const ENDERECO_RECUSADO = [
  'Fortnum & Mason',
  'Livraria Bertrand',
  'Museu do Amanhã',
  'Cervejaria Ramiro',
  'Casa de Anne Frank',
];
/** Nenhum resultado tem o nome, nem as palavras com o CEP, nem o CEP com um tipo que combine. */
const SEM_PONTO = [
  'Jardim de Luxemburgo',
  'Catedral de São Paulo',
  'Ponte da Torre',
  'Panteão',
  // F12 (P298): vários com o nome igual, a mais de 150 m, e o texto não tem número: nenhum serve.
  'Castelo de São Jorge',
];
/** Os que só o endereço salva: pelo nome, ficam sem ponto. */
const SEM_PONTO_PELO_NOME = [...SEM_PONTO, 'Galerias Lafayette Haussmann', 'Basílica de Sacré-Cœur'];
/**
 * Sem tipo: nenhum estabelecimento no raio, nem vizinho com tipo, com nome igual ao do link ou que seja o começo dele.
 * O ibis: "Hôtel Ibis Paris Montmartre" e "Paris Montmartre 18ème" não são o começo de "ibis Paris Montmartre 18ème".
 */
const SEM_TIPO = [
  'Torre de Londres',
  'Galerias Lafayette Haussmann',
  'Jardim de Luxemburgo',
  'The Savoy',
  'Catedral de São Paulo',
  'Sagrada Família',
  'Ponte da Torre',
  'Museu Rodin',
  'Panteão',
  'Basílica de Sacré-Cœur',
  'ibis Paris Montmartre 18ème',
];
/** Os que a busca no raio não acha e a reserva de 20 vizinhos acha. */
const PELA_RESERVA = ['Coliseu', 'Padella', 'Le Bon Marché Rive Gauche'];
/** Só com a reserva, faltariam também estes, longe do pino ou depois do 20º vizinho. */
const SEM_TIPO_SO_COM_A_RESERVA = [
  ...SEM_TIPO,
  'Livraria Bertrand',
  'Premier Inn London County Hall',
  'Flat Iron Covent Garden',
];
const MAIS_DE_UM_PERTO: [nome: string, lat: number, lng: number][] = [
  ['Borough Market', 51.50558, -0.0902],
  ['The Savoy', 51.5103, -0.1209],
  ['Mosteiro dos Jerónimos', 38.69801, -9.20574],
];
/** Metros até o pino. O endereço do Coliseu é a praça, a 166 m. */
const limite = (nome: string) => (nome === 'Coliseu' ? 170 : 150);

/** As filiais: o nome da rede que tem de estar ao lado do endereço, e o tipo. */
const REDES: [texto: string, rede: string | null, tipo: string | null][] = [
  // Sem confirmação: nenhum vizinho com o nome da rede.
  ['Starbucks, 32 Rue Saint-Lazare', null, null],
  ['Franco Manca, 144 Old Brompton Rd', null, null],
  ['Paul, 77 Rue de Seine', 'Paul', 'cafe'],
  ['Pret A Manger, 40 Bernard St', 'Pret A Manger', 'restaurante'],
  ['Five Guys, 1-3 Long Acre', 'Five Guys', 'restaurante'],
  ['Five Guys, 49-51 Av. des Champs-Élysées', 'Five Guys', 'restaurante'],
  ['Premier Inn London Southwark Bankside, 34 Park St', 'Premier Inn', 'hotel'],
  ['ibis Paris Gare du Nord Château Landon 10ème, 197 Rue La Fayette', 'ibis', 'hotel'],
  ['Waterstones, 203-206 Piccadilly', 'Waterstones', 'loja'],
  ["McDonald's, 119 Rue Saint-Lazare", "McDonald's", 'restaurante'],
  ['Zara, 2 Rue Halévy', 'Zara', 'loja'],
  ["Monoprix, 21 Av. de l'Opéra", 'Monoprix', 'loja'],
];

// ---------- Da resposta do serviço para as funções, como a Interface descreve ----------
const pelaBusca = (a: Pick<Amostra, 'texto' | 'busca' | 'buscaEndereco'>) => {
  const { nome, cep, endereco } = partesDoTexto(a.texto);
  return escolherCandidato(
    nome,
    cep,
    a.busca.map((r) => ({
      nomes: r.nomes,
      estabelecimento: r.result_type === 'amenity',
      categoria: r.category ?? '',
      cep: r.postcode,
      lat: r.lat,
      lng: r.lon,
    })),
    endereco !== null && !peloEndereco(a),
  );
};
const peloEndereco = (a: Pick<Amostra, 'texto' | 'buscaEndereco'>) => {
  const { cep, endereco } = partesDoTexto(a.texto);
  if (!endereco || !a.buscaEndereco) return null;
  return escolherEndereco(
    endereco,
    cep,
    a.buscaEndereco.map((r) => ({
      edificio: ['building', 'amenity'].includes(r.result_type),
      numero: r.housenumber ?? null,
      // A amostra não guardou a rua: vale a regra de antes.
      rua: null,
      cep: r.postcode,
      lat: r.lat,
      lng: r.lon,
    })),
  );
};
const vizinho = (a: Amostra, onde: keyof Amostra['perto'], nomes: string[]) => {
  const perto = a.perto[onde];
  if (!perto) throw new Error(`${a.texto}: a amostra não tem os vizinhos (${onde})`);
  return escolherVizinho(
    nomes,
    perto.map((i) => ({ nomes: a.vizinhos[i]![0], marcas: a.vizinhos[i]![1], ref: `W${i}`, wikidata: null })),
  );
};
/** A etapa do tipo, como a Interface descreve: nome no raio, ficha e, sem tipo, os 20 vizinhos. */
const etapaDoTipo = (a: Amostra): { via: 'ficha' | 'reserva'; tipo: string | null } => {
  const nome = nomeDe(a);
  const achado = escolherNoRaio(
    nome,
    a.noRaio.map((r) => ({ nomes: r.nomes, estabelecimento: r.result_type === 'amenity', id: r.id })),
  );
  if (achado) {
    // Outra escolha pediria uma ficha que a medição não pediu.
    if (a.ficha?.id !== achado.id) throw new Error(`${a.texto}: escolheu ${achado.id}, sem ficha na amostra`);
    const tipo = tipoDoLugar(a.ficha.marcas);
    if (tipo) return { via: 'ficha', tipo };
  }
  if (!a.vizinhos20) throw new Error(`${a.texto}: a amostra não tem a reserva`);
  const v = escolherVizinho(
    [nome],
    a.vizinhos20.map(([nomes, marcas], i) => ({ nomes, marcas, ref: `W${i}`, wikidata: null })),
  );
  return { via: 'reserva', tipo: v && tipoDoLugar(v.marcas) };
};
const metros = ([lat, lng]: [number, number], p: { lat: number; lng: number }) =>
  Math.hypot(p.lat - lat, (p.lng - lng) * Math.cos((lat * Math.PI) / 180)) * 111_195;
const nomesOnde = (lista: Amostra[], f: (a: Amostra) => boolean) => lista.filter(f).map(nomeDe).sort();
const ordenar = (nomes: string[]) => [...nomes].sort();

describe('C28: amostra gravada, os 56 lugares', () => {
  it('C28: a amostra está inteira, com o crédito, e cada lugar tem um tipo esperado', () => {
    expect([lugares.length, filiais.length]).toEqual([56, 12]);
    expect(readFileSync('tests/scripts/dados/f10-geoapify.jsonl', 'utf8').split('\n')[0]).toMatch(
      /© OpenStreetMap contributors, ODbL.*Geoapify/,
    );
    expect(ordenar(Object.values(TIPOS).flat())).toEqual(nomesOnde(lugares, () => true));
  });

  it('C28: partesDoTexto: endereco é o texto depois do nome, só com CEP e número', () => {
    for (const a of amostras) {
      const esperado = SEM_ENDERECO.includes(nomeDe(a)) ? null : a.texto.slice(a.texto.indexOf(',') + 1).trim();
      expect(partesDoTexto(a.texto).endereco, a.texto).toBe(esperado);
    }
  });

  it('C28: escolherEndereco recusa só os de outro CEP; os aceitos ficam a até 150 m do pino (Coliseu: 166)', () => {
    const comEndereco = lugares.filter((a) => ![...SEM_ENDERECO, ...SEM_RESPOSTA_DO_ENDERECO].includes(nomeDe(a)));
    for (const a of lugares) expect(a.buscaEndereco !== null, nomeDe(a)).toBe(comEndereco.includes(a));
    expect(nomesOnde(comEndereco, (a) => !peloEndereco(a))).toEqual(ordenar(ENDERECO_RECUSADO));
    for (const a of comEndereco) {
      const p = peloEndereco(a);
      if (p) expect(metros(a.pino!, p), a.texto).toBeLessThanOrEqual(limite(nomeDe(a)));
    }
  });

  it('C28: endereço primeiro e nome depois: 51 pontos certos, nenhum errado, 5 sem ponto', () => {
    const ponto = (a: Amostra) => peloEndereco(a) ?? pelaBusca(a);
    expect(nomesOnde(lugares, (a) => !ponto(a))).toEqual(ordenar(SEM_PONTO));
    for (const a of lugares) {
      const p = ponto(a);
      if (p) expect(metros(a.pino!, p), a.texto).toBeLessThanOrEqual(limite(nomeDe(a)));
    }
  });

  it('C28: escolherCandidato sozinho, nos 56: nenhum ponto errado além do ibis Montmartre (P277)', () => {
    // O erro conhecido da busca por nome; pelo endereço, o teste acima exige o ponto certo.
    const semIbis = lugares.filter((a) => nomeDe(a) !== 'ibis Paris Montmartre 18ème');
    expect(nomesOnde(semIbis, (a) => !pelaBusca(a))).toEqual(ordenar(SEM_PONTO_PELO_NOME));
    for (const a of semIbis) {
      const p = pelaBusca(a);
      if (p) expect(metros(a.pino!, p), a.texto).toBeLessThanOrEqual(150);
    }
  });

  // Os outros têm um candidato só a até 150 m do pino, ou o único do pedido do endereço: o teste acima já fixa qual é.
  it('C39: os 3 com mais de um candidato perto do pino continuam no mesmo ponto: o primeiro da lista perto dele', () => {
    for (const [nome, lat, lng] of MAIS_DE_UM_PERTO) {
      const a = lugares.find((x) => nomeDe(x) === nome)!;
      expect(peloEndereco(a), nome).toBeNull();
      expect(pelaBusca(a), nome).toMatchObject({ lat, lng });
    }
  });

  it('C28: P277 e P283: o ibis Montmartre dá certo pelo endereço no ponto, e fica sem tipo: nenhum vizinho começa o nome', () => {
    const ibis = lugares.find((a) => nomeDe(a) === 'ibis Paris Montmartre 18ème')!;
    const p = peloEndereco(ibis);
    expect(p).not.toBeNull();
    expect(metros(ibis.pino!, p!)).toBeLessThanOrEqual(150);
    // Os dois hotéis parecidos estão na lista, e são recusados pelo nome.
    const nomes = ibis.perto.endereco!.flatMap((i) => ibis.vizinhos[i]![0]);
    expect(nomes).toEqual(expect.arrayContaining(['Hôtel Ibis Paris Montmartre', 'Paris Montmartre 18ème']));
    expect(vizinho(ibis, 'endereco', [nomeDe(ibis)])).toBeNull();
  });

  it.each(lugares.map((a) => [nomeDe(a), a] as const))('C28 e C33: etapa do tipo, com a ficha: %s', (nome, a) => {
    expect(etapaDoTipo(a)).toEqual({
      via: SEM_TIPO.includes(nome) || PELA_RESERVA.includes(nome) ? 'reserva' : 'ficha',
      tipo: SEM_TIPO.includes(nome) ? null : tipoCerto(nome),
    });
  });

  it('C33: 45 dos 56 com o tipo certo e nenhum errado, com a ficha em 42', () => {
    const r = lugares.map((a) => ({ nome: nomeDe(a), ...etapaDoTipo(a) }));
    expect(r.filter((x) => x.tipo && x.tipo !== tipoCerto(x.nome))).toEqual([]);
    expect(r.filter((x) => x.tipo)).toHaveLength(45);
    expect(r.filter((x) => x.via === 'ficha')).toHaveLength(42);
  });

  it('C28: a reserva sozinha, 20 vizinhos do pino e só o nome do link: 42 de 56, e só o Borough Market errado', () => {
    for (const a of lugares) {
      const nome = nomeDe(a);
      const v = vizinho(a, 'pino', [nome]);
      // Borough Market: um memorial com o mesmo nome, mais perto. A ficha acerta.
      const esperado = nome === 'Borough Market' ? 'atracao' : tipoCerto(nome);
      expect(v && tipoDoLugar(v.marcas), nome).toBe(SEM_TIPO_SO_COM_A_RESERVA.includes(nome) ? null : esperado);
    }
  });
});

describe('C28: amostra gravada, as 12 filiais de rede (P277)', () => {
  it.each(REDES)('C28: %s: endereço aceito, com o número e o CEP do texto; vizinho: %s', (inicio, rede, tipo) => {
    const a = filiais.find((x) => x.texto.startsWith(`${inicio},`))!;
    const p = peloEndereco(a);
    expect(p).not.toBeNull();
    // O CEP e o número, conferidos aqui direto no texto.
    expect(a.texto).toContain(p!.cep!);
    const limites = (s: string) => s.split('-').map(Number);
    const doTexto = limites(/, (\d+(?:-\d+)?) /.exec(a.texto)![1]!);
    const doPonto = limites(p!.numero!);
    expect(doPonto[0]!).toBeLessThanOrEqual(doTexto.at(-1)!);
    expect(doPonto.at(-1)!).toBeGreaterThanOrEqual(doTexto[0]!);

    const v = vizinho(a, 'endereco', [nomeDe(a)]);
    if (!rede) return expect(v).toBeNull();
    expect(v).not.toBeNull();
    expect(v!.nomes.some((n) => n.toLowerCase().includes(rede.toLowerCase()))).toBe(true);
    expect(tipoDoLugar(v!.marcas)).toBe(tipo);
  });

  it.each(REDES)('C33: %s: etapa do tipo em volta do endereço; rede: %s', (inicio, rede, tipo) => {
    const a = filiais.find((x) => x.texto.startsWith(`${inicio},`))!;
    // O ibis: a ficha vem de outra base, sem as marcas do OpenStreetMap.
    const pelaReserva = !rede || rede === 'ibis';
    expect(etapaDoTipo(a)).toEqual({ via: pelaReserva ? 'reserva' : 'ficha', tipo });
  });
});

describe('C35: amostra gravada, a busca pelo nome depois do endereço recusado (P283)', () => {
  const candidatos = (a: Amostra) =>
    a.busca.map((r) => ({
      nomes: r.nomes,
      estabelecimento: r.result_type === 'amenity',
      categoria: r.category ?? '',
      cep: r.postcode,
      lat: r.lat,
      lng: r.lon,
    }));

  /** P284: mais de uma filial de nome igual no CEP pedido, a mais de 150 m: não dá para saber qual é. */
  const VARIAS_NO_CEP = [
    'Starbucks, 32 Rue Saint-Lazare, 75009 Paris, França',
    'Paul, 77 Rue de Seine, 75006 Paris, França',
    'Pret A Manger, 40 Bernard St, London WC1N 1LE, Reino Unido',
    'Waterstones, 203-206 Piccadilly, London W1J 9HD, Reino Unido',
    "McDonald's, 119 Rue Saint-Lazare, 75008 Paris, França",
    'Zara, 2 Rue Halévy, 75009 Paris, França',
    "Monoprix, 21 Av. de l'Opéra, 75001 Paris, França",
  ];
  const umaSo = filiais.filter((a) => !VARIAS_NO_CEP.includes(a.texto));

  it.each(umaSo.map((a) => [a.texto, a] as const))('C35: %s: só serve a filial do CEP pedido', (_, a) => {
    const { nome, cep } = partesDoTexto(a.texto);
    expect(escolherCandidato(nome, cep, candidatos(a), true)?.cep).toBe(cep);
  });

  it.each(VARIAS_NO_CEP)('C40: %s: várias filiais no CEP pedido: nenhuma serve', (texto) => {
    const a = filiais.find((x) => x.texto === texto)!;
    const { nome, cep } = partesDoTexto(texto);
    // A premissa, conferida nos dados.
    const [primeira, ...outras] = a.busca.filter((r) => r.nomes.includes(nome) && r.postcode === cep);
    const longe = outras.filter((r) => metros([primeira!.lat, primeira!.lon], { lat: r.lat, lng: r.lon }) > 150);
    expect(longe.length).toBeGreaterThan(0);
    expect(escolherCandidato(nome, cep, candidatos(a), true)).toBeNull();
    // F12 (P298): também sem o endereço recusado, como num texto sem número.
    expect(escolherCandidato(nome, cep, candidatos(a))).toBeNull();
    const semNumero = partesDoTexto(texto.replace(/, \d[\d-]* /, ', '));
    expect(semNumero).toMatchObject({ nome, cep, endereco: null });
  });

  it.each(['Pret A Manger', 'Franco Manca', 'Five Guys', 'Waterstones'])(
    'C35: %s: sem a do CEP pedido, sobram filiais de outros bairros: nenhuma serve',
    (rede) => {
      const a = filiais.find((x) => nomeDe(x) === rede)!;
      const { nome, cep } = partesDoTexto(a.texto);
      const outras = candidatos(a).filter((c) => c.cep !== cep);
      expect(outras.length).toBeGreaterThan(1);
      expect(escolherCandidato(nome, cep, outras, true)).toBeNull();
      // F12 (P298): também sem o endereço recusado. Controle: uma filial sozinha serve pelo nome.
      expect(escolherCandidato(nome, cep, outras)).toBeNull();
      expect(escolherCandidato(nome, cep, [outras[0]!])).toEqual(outras[0]);
    },
  );
});

// ---------- C39: os países em que o CEP tem outro formato ----------
interface AmostraPaises {
  texto: string;
  /** O ponto posto à mão; nas redes, o do prédio que a Geoapify dá para o endereço. */
  pino: [number, number];
  rede: boolean;
  /** Os textos pedidos ao serviço, e as respostas; null no que a busca não chega a pedir (menos nas duas filiais do C40). */
  textoEndereco: string | null;
  buscaEndereco: Resultado[] | null;
  textoBusca: string;
  busca: Resultado[] | null;
}
const arquivoPaises = readFileSync('tests/scripts/dados/f10-geoapify-paises.jsonl', 'utf8').trim().split('\n');
const paises = arquivoPaises.slice(1).map((linha) => JSON.parse(linha) as AmostraPaises);

/** Nome e começo do endereço → de onde vem o ponto; no nome, a posição do candidato certo na lista. */
const PAISES: [inicio: string, via: 'endereço' | 'nome' | null, posicao?: number][] = [
  ['Rijksmuseum,', 'endereço'],
  ['Casa de Anne Frank,', 'nome', 1],
  ['Museu Van Gogh,', 'endereço'],
  // As ruas de mesmo nome vêm antes; o parque é o terceiro.
  ['Vondelpark,', 'nome', 2],
  ['Mauritshuis,', 'endereço'],
  ['Atomium,', 'endereço'],
  ['Manneken Pis,', 'nome', 0],
  ['Grand-Place,', 'nome', 0],
  ['Campanário de Bruges,', 'endereço'],
  ['Palácio de Schönbrunn,', 'endereço'],
  ['Catedral de Santo Estêvão,', 'endereço'],
  ['Café Central,', 'endereço'],
  ['Palácio Belvedere,', 'endereço'],
  // Dois iguais a mais de 150 m um do outro, com outro CEP.
  ['Guinness Storehouse,', null],
  ['Trinity College Dublin,', 'nome', 0],
  ['The Temple Bar Pub,', 'endereço'],
  ['Castelo de Dublin,', 'nome', 0],
  // Só o CEP bate, e a categoria veio vazia: a trava de tipo recusa.
  ['Catedral de Notre-Dame,', null],
  ['Kunsthaus Zürich,', 'endereço'],
  // Nada com o nome; "Castelo", a 1.859 km, é uma palavra genérica do pedido.
  ['Castelo de Praga,', null],
  ['Museu Vasa,', 'endereço'],
  ['Castelo de Wawel,', 'endereço'],
  ['Museu da Acrópole,', 'nome', 0],
  ['HEMA,', 'endereço'],
  ['Albert Heijn,', 'endereço'],
  ["McDonald's,", 'endereço'],
  ['Starbucks, Kärntner', 'endereço'],
  ['Zara,', 'endereço'],
  ['H&M,', 'endereço'],
  ['Five Guys,', 'nome', 0],
  // Cinco filiais, nenhuma com o CEP pedido.
  ['Starbucks, 1 College Green', null],
];

describe('C39: amostra gravada, 31 lugares públicos de 10 países', () => {
  const pontoDe = (a: AmostraPaises) => {
    const pelo = peloEndereco(a);
    if (pelo) return { via: 'endereço', ponto: pelo };
    if (!a.busca) throw new Error(`${a.texto}: a amostra não tem a busca pelo nome`);
    const ponto = pelaBusca({ ...a, busca: a.busca });
    return { via: ponto && 'nome', ponto };
  };

  it('C39: a amostra está inteira, com o mesmo crédito da outra', () => {
    expect(arquivoPaises[0]).toBe(readFileSync('tests/scripts/dados/f10-geoapify.jsonl', 'utf8').split('\n')[0]);
    expect(paises).toHaveLength(31);
    expect(paises.map((a, i) => a.texto.startsWith(PAISES[i]![0]))).toEqual(paises.map(() => true));
  });

  it.each(PAISES)('C39: %s ponto por: %s', (inicio, via, posicao) => {
    const a = paises.find((x) => x.texto.startsWith(inicio))!;
    // O que a busca pede é o que foi gravado; na Irlanda, sem o código.
    const { nome, cidade, endereco } = partesDoTexto(a.texto);
    expect(endereco).toBe(a.textoEndereco);
    expect(`${nome}, ${cidade}`).toBe(a.textoBusca);

    const r = pontoDe(a);
    expect(r.via).toBe(via);
    if (!r.ponto) return;
    const certo = via === 'endereço' ? a.buscaEndereco![0]! : a.busca![posicao!]!;
    expect(r.ponto).toMatchObject({ lat: certo.lat, lng: certo.lon });
    const d = metros(a.pino, r.ponto);
    if (inicio === 'Vondelpark,') expect(Math.round(d)).toBe(317);
    else expect(d).toBeLessThanOrEqual(300);
  });

  it.each(['H&M, Rue Neuve 17', 'Starbucks, Kärntner Straße 34'])(
    'C40: %s: se o endereço fosse recusado, as outras filiais do mesmo CEP não serviriam',
    (inicio) => {
      const a = paises.find((x) => x.texto.startsWith(inicio))!;
      const candidatos = { texto: a.texto, busca: a.busca! };
      expect(pelaBusca({ ...candidatos, buscaEndereco: [] })).toBeNull();
      // F12 (P298): também com `enderecoRecusado` falso; antes, o nome dava a primeira, longe do prédio.
      expect(pelaBusca({ ...candidatos, buscaEndereco: a.buscaEndereco })).toBeNull();
      expect(metros(a.pino, { lat: a.busca![0]!.lat, lng: a.busca![0]!.lon })).toBeGreaterThan(300);
    },
  );

  it('C39: 26 a até 300 m, só o Vondelpark além disso, e 4 sem ponto', () => {
    const r = paises.map((a) => ({ nome: a.texto.split(',')[0]!, pino: a.pino, ponto: pontoDe(a).ponto }));
    expect(r.filter((x) => x.ponto && metros(x.pino, x.ponto) <= 300)).toHaveLength(26);
    expect(r.filter((x) => x.ponto && metros(x.pino, x.ponto) > 300).map((x) => x.nome)).toEqual(['Vondelpark']);
    expect(r.filter((x) => !x.ponto)).toHaveLength(4);
  });
});

describe('C41 e C42: respostas gravadas, com CEP de 4 dígitos e com a parada de nome igual', () => {
  const candidatos = (busca: Resultado[]) =>
    busca.map((r) => ({
      nomes: r.nomes,
      estabelecimento: r.result_type === 'amenity',
      categoria: r.category ?? '',
      cep: r.postcode,
      lat: r.lat,
      lng: r.lon,
    }));

  it('C41: "Bistrô Inventado, 1000 Bruxelles, Bélgica": as lojas H&M do mesmo CEP não servem', () => {
    const lista = candidatos(paises.find((a) => a.texto.startsWith('H&M,'))!.busca!);
    // A premissa, conferida nos dados.
    expect(lista.map((c) => c.cep)).toEqual(['1000', '1000']);
    const { nome, cep } = partesDoTexto('Bistrô Inventado, 1000 Bruxelles, Bélgica');
    expect([nome, cep]).toEqual(['Bistrô Inventado', '1000']);
    expect(escolherCandidato(nome, cep, lista)).toBeNull();
    expect(escolherCandidato(nome, cep, lista, true)).toBeNull();
  });

  it('C42: Oceanário de Lisboa, com a recusa simulada: ponto a até 300 m do pino, nas duas ordens', () => {
    const a = lugares.find((x) => nomeDe(x) === 'Oceanário de Lisboa')!;
    const lista = candidatos(a.busca);
    const { nome, cep } = partesDoTexto(a.texto);
    // A premissa: a parada de ônibus tem o mesmo nome e o mesmo CEP, a mais de 150 m do aquário.
    const parada = lista.find((c) => c.categoria.startsWith('public_transport'))!;
    const aquario = lista.find((c) => c !== parada)!;
    expect(parada).toMatchObject({ nomes: expect.arrayContaining([nome]), cep });
    expect(metros([aquario.lat, aquario.lng], parada)).toBeGreaterThan(150);

    for (const ordem of [lista, lista.toReversed()]) {
      const p = escolherCandidato(nome, cep, ordem, true);
      expect(p).toEqual(aquario);
      expect(metros(a.pino!, p!)).toBeLessThanOrEqual(300);
    }
  });
});
