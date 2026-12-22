import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  escolherCandidato,
  escolherEndereco,
  escolherVizinho,
  partesDoTexto,
  tipoDoLugar,
} from '../../src/shared/ponto-osm';

// F10, PR 3, C28: as funções puras contra a amostra gravada: 56 lugares públicos e 12 filiais de rede, escritos à mão.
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
  /** Posições em `vizinhos`, do mais perto ao mais longe, em volta de cada ponto. */
  perto: Record<'endereco' | 'ponto' | 'pino', number[] | null>;
  vizinhos: [nomes: string[], marcas: Record<string, string>][];
}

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

/** Sem número fora do CEP, ou (Anne Frank) com um CEP que a regra não lê. */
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
  'Mosteiro dos Jerónimos',
  'Tate Modern',
  'Ponte da Torre',
  'Palácio de Buckingham',
  'Premier Inn London County Hall',
  'Panteão',
  'Centro Pompidou',
  'Castelo de São Jorge',
  'Elevador de Santa Justa',
  'Oceanário de Lisboa',
  'Casa de Anne Frank',
];
/** O serviço respondeu com outro CEP: a busca segue pelo nome. */
const ENDERECO_RECUSADO = ['Fortnum & Mason', 'Livraria Bertrand', 'Museu do Amanhã', 'Cervejaria Ramiro'];
/** Nenhum resultado tem o nome, nem as palavras com o CEP, nem o CEP com um tipo que combine. */
const SEM_PONTO = ['Jardim de Luxemburgo', 'Catedral de São Paulo', 'Ponte da Torre', 'Panteão'];
/** Os que só o endereço salva: pelo nome, ficam sem ponto. */
const SEM_PONTO_PELO_NOME = [...SEM_PONTO, 'Galerias Lafayette Haussmann', 'Basílica de Sacré-Cœur'];
/** Têm ponto, mas nenhum vizinho com tipo tem o nome pedido (nem o do candidato), igual ou contido nele. */
const SEM_TIPO = [
  'Galerias Lafayette Haussmann',
  'The Savoy',
  'Sagrada Família',
  'Museu Rodin',
  'Basílica de Sacré-Cœur',
];
/** O mesmo, em volta do pino, só com o nome do link: 45 de 56 com tipo, como na Etapa 0. */
const SEM_TIPO_PELO_PINO = [
  ...SEM_TIPO,
  ...SEM_PONTO,
  'Torre de Londres',
  'Livraria Bertrand', // o ponto do OpenStreetMap fica a 100 m do pino
];
/** Tipo errado conhecido (Etapa 0): um memorial com o mesmo nome, e o museu que há dentro do mosteiro. */
const TIPO_CONHECIDO: Record<string, string> = { 'Borough Market': 'atracao', 'Mosteiro dos Jerónimos': 'museu' };
const TIPO_CONHECIDO_PELO_PINO: Record<string, string> = { 'Borough Market': 'atracao' };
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
const pelaBusca = (a: Amostra) => {
  const { nome, cep } = partesDoTexto(a.texto);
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
  );
};
const peloEndereco = (a: Amostra) => {
  const { cep, endereco } = partesDoTexto(a.texto);
  if (!endereco || !a.buscaEndereco) return null;
  return escolherEndereco(
    endereco,
    cep,
    a.buscaEndereco.map((r) => ({
      edificio: ['building', 'amenity'].includes(r.result_type),
      numero: r.housenumber ?? null,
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
    const comEndereco = lugares.filter((a) => !SEM_ENDERECO.includes(nomeDe(a)));
    expect(nomesOnde(comEndereco, (a) => !peloEndereco(a))).toEqual(ordenar(ENDERECO_RECUSADO));
    for (const a of comEndereco) {
      const p = peloEndereco(a);
      if (p) expect(metros(a.pino!, p), a.texto).toBeLessThanOrEqual(limite(nomeDe(a)));
    }
  });

  it('C28: endereço primeiro e nome depois: 52 pontos certos, nenhum errado, 4 sem ponto', () => {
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

  it('C28: P277: o ibis Montmartre dá certo pelo endereço, no ponto e no tipo', () => {
    const ibis = lugares.find((a) => nomeDe(a) === 'ibis Paris Montmartre 18ème')!;
    const p = peloEndereco(ibis);
    expect(p).not.toBeNull();
    expect(metros(ibis.pino!, p!)).toBeLessThanOrEqual(150);
    expect(tipoDoLugar(vizinho(ibis, 'endereco', [nomeDe(ibis)])!.marcas)).toBe('hotel');
  });

  it.each(lugares.filter((a) => !SEM_PONTO.includes(nomeDe(a))).map((a) => [nomeDe(a), a] as const))(
    'C28: tipo pelo ponto achado: %s',
    (nome, a) => {
      // Endereço aceito: só o nome pedido. Pelo nome: também os do candidato.
      const v = peloEndereco(a) ? vizinho(a, 'endereco', [nome]) : vizinho(a, 'ponto', [nome, ...pelaBusca(a)!.nomes]);
      expect(v && tipoDoLugar(v.marcas)).toBe(
        SEM_TIPO.includes(nome) ? null : (TIPO_CONHECIDO[nome] ?? tipoCerto(nome)),
      );
    },
  );

  it('C28: tipo pelo pino, só com o nome do link: 45 de 56, e só o Borough Market errado', () => {
    for (const a of lugares) {
      const nome = nomeDe(a);
      const v = vizinho(a, 'pino', [nome]);
      expect(v && tipoDoLugar(v.marcas), nome).toBe(
        SEM_TIPO_PELO_PINO.includes(nome) ? null : (TIPO_CONHECIDO_PELO_PINO[nome] ?? tipoCerto(nome)),
      );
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
});
