import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { escolherCandidato, escolherVizinho, partesDoTexto, tipoDoLugar } from '../../src/shared/ponto-osm';

// F10, PR 3, C28: as quatro funções puras da Interface, e a configuração que mantém os testes longe da Geoapify (C32).
// Só pontos turísticos famosos e nomes inventados; coordenadas aproximadas. Busca e API: tests/unit/f10-pontos.test.ts.

type Candidato = Parameters<typeof escolherCandidato>[2][number];
type Vizinho = Parameters<typeof escolherVizinho>[1][number];

/** Candidato que não serve por nada do que o teste não disser. */
const cand = (nomes: string | string[], extra: Partial<Candidato> = {}): Candidato => ({
  nomes: [nomes].flat(),
  estabelecimento: true,
  categoria: '',
  cep: null,
  lat: 1.5,
  lng: 2.5,
  ...extra,
});
const viz = (nomes: string | string[], marcas: Record<string, string>, ref = 'W1'): Vizinho => ({
  nomes: [nomes].flat(),
  marcas,
  ref,
  wikidata: null,
});
/** Escolhe a partir do texto do link, como a busca faz. */
const escolher = (texto: string, candidatos: Candidato[]) => {
  const { nome, cep } = partesDoTexto(texto);
  return escolherCandidato(nome, cep, candidatos);
};

const BRITANICO = 'Museu Britânico, Great Russell St, London WC1B 3DG, Reino Unido';
const COLISEU = 'Coliseu, Piazza del Colosseo, 1, 00184 Roma RM, Itália';
const SAGRADA = 'Sagrada Família, C/ de Mallorca, 401, 08013 Barcelona, Espanha';
const CRISTO = 'Cristo Redentor, Parque Nacional da Tijuca, Rio de Janeiro - RJ, 22241-125, Brasil';
const DISHOOM = "Dishoom Covent Garden, 12 Upper St Martin's Ln, London WC2H 9FB, Reino Unido";
const LUXEMBURGO = 'Jardim de Luxemburgo, 75006 Paris, França';
const LAFAYETTE = 'Galerias Lafayette, 40 Bd Haussmann, 75009 Paris, França';
const ARCO = 'Arco do Triunfo, Pl. Charles de Gaulle, 75008 Paris, França';
const PORTUGAL = 'Museu Inventado, Rua Fictícia 10, 1000-001 Lisboa, Portugal';

describe('C28: partesDoTexto', () => {
  it('C28: nome até a primeira vírgula; CEP do Reino Unido, de Portugal, do Brasil e de 5 dígitos', () => {
    for (const [texto, nome, cep] of [
      [BRITANICO, 'Museu Britânico', 'WC1B 3DG'],
      [DISHOOM, 'Dishoom Covent Garden', 'WC2H 9FB'],
      [PORTUGAL, 'Museu Inventado', '1000-001'],
      [CRISTO, 'Cristo Redentor', '22241-125'],
      [COLISEU, 'Coliseu', '00184'],
      [SAGRADA, 'Sagrada Família', '08013'],
      [LUXEMBURGO, 'Jardim de Luxemburgo', '75006'],
    ] as const)
      expect(partesDoTexto(texto), texto).toMatchObject({ nome, cep });
  });

  it('C28: cidade: sai o país e fica o último pedaço; quando ele é só um CEP, vai junto do anterior', () => {
    expect(partesDoTexto(COLISEU).cidade).toBe('00184 Roma RM');
    expect(partesDoTexto(BRITANICO).cidade).toBe('London WC1B 3DG');
    expect(partesDoTexto(LUXEMBURGO).cidade).toBe('75006 Paris');
    const { cidade } = partesDoTexto(CRISTO);
    expect(cidade).toContain('Rio de Janeiro - RJ');
    expect(cidade).toContain('22241-125');
    expect(cidade).not.toMatch(/Brasil|Tijuca/);
  });

  it('C28: um pedaço só depois do nome não é tratado como país', () => {
    expect(partesDoTexto('Café Exemplo, Lisboa')).toEqual({ nome: 'Café Exemplo', cidade: 'Lisboa', cep: null });
  });

  it('Borda: sem vírgula: cidade vazia e CEP null; sem CEP: null', () => {
    expect(partesDoTexto('Museu Inventado')).toEqual({ nome: 'Museu Inventado', cidade: '', cep: null });
    expect(partesDoTexto('Café Exemplo, Rua Fictícia 10, Lisboa, Portugal')).toEqual({
      nome: 'Café Exemplo',
      cidade: 'Lisboa',
      cep: null,
    });
  });
});

describe('C28: escolherCandidato', () => {
  it('C28: aceita o nome igual, em qualquer idioma, sem acento, maiúscula nem pontuação', () => {
    for (const [texto, nomes, cep] of [
      [BRITANICO, ['British Museum', 'Museu Britânico'], 'WC1B 3DG'],
      [COLISEU, ['Colosseo', 'COLISEU'], '00184'],
      [SAGRADA, ['Sagrada Familia'], '08013'],
      [CRISTO, ['Cristo-Redentor'], '22241-125'],
      // Nome igual serve mesmo com outro CEP ou sem ele.
      [BRITANICO, ['museu britanico'], null],
      [COLISEU, ['Coliseu'], '00185'],
    ] as const) {
      const certo = cand([...nomes], { cep });
      expect(escolher(texto, [certo]), `${texto} / ${nomes.join()}`).toEqual(certo);
    }
  });

  it('C28: só o CEP igual também serve, quando nenhuma trava impede', () => {
    const certo = cand('Basílica Expiatória', { cep: '08013', categoria: 'tourism.sights' });
    expect(escolher(SAGRADA, [cand('Outra coisa', { cep: '08014' }), certo])).toEqual(certo);
  });

  it('C28: palavras todas no nome pedido ("Dishoom") só com o mesmo CEP; sem CEP no texto, bastam as palavras', () => {
    const certo = cand('Dishoom', { cep: 'WC2H 9FB' });
    expect(escolher(DISHOOM, [cand('Dishoom', { cep: 'E2 7JE' }), certo])).toEqual(certo);
    expect(escolher(DISHOOM, [cand('Dishoom', { cep: 'E2 7JE' })])).toBeNull();
    expect(escolher(DISHOOM, [cand('Dishoom')])).toBeNull();
    const semCep = cand('Dishoom');
    expect(escolher('Dishoom Covent Garden', [semCep])).toEqual(semCep);
  });

  it('C28: recusa o museu do mesmo CEP no lugar do jardim (trava de tipo); o jardim do mesmo CEP serve', () => {
    const museu = cand('Museu Inventado', { cep: '75006', categoria: 'entertainment.museum' });
    expect(escolher(LUXEMBURGO, [museu])).toBeNull();
    const jardim = cand('Le Jardin', { cep: '75006', categoria: 'leisure.park.garden' });
    expect(escolher(LUXEMBURGO, [museu, jardim])).toEqual(jardim);
  });

  it('C28: a trava vale também com o tipo em inglês, francês, espanhol e italiano', () => {
    const loja = cand('Coisa', { cep: '75006', categoria: 'commercial.clothing' });
    for (const nome of [
      'Garden',
      'Jardin',
      'Museum',
      'Musée',
      'Museo',
      'Park',
      'Parc',
      'Church',
      'Église',
      'Iglesia',
      'Chiesa',
      'Cathedral',
      'Cattedrale',
      'Basilica',
    ])
      expect(escolherCandidato(`${nome} Inventado`, '75006', [loja]), nome).toBeNull();
    // Controle: sem palavra de tipo, o mesmo candidato serve.
    expect(escolherCandidato('Coisa Inventada', '75006', [loja])).toEqual(loja);
  });

  it('C28: recusa a loja "Galerias" de outro país no lugar das Galerias Lafayette', () => {
    expect(escolher(LAFAYETTE, [cand('Galerias', { cep: '01000-000', categoria: 'commercial' })])).toBeNull();
    expect(escolher(LAFAYETTE, [cand('Galerias', { categoria: 'commercial' })])).toBeNull();
  });

  it('C28: recusa a estação de nome diferente e mesmo CEP no lugar do monumento', () => {
    const estacao = { cep: '75008', categoria: 'public_transport.subway' };
    expect(escolher(ARCO, [cand('Estação Inventada', estacao)])).toBeNull();
    expect(escolher(ARCO, [cand('Estação Inventada', { ...estacao, estabelecimento: false })])).toBeNull();
  });

  it('C28: um CEP sozinho nunca serve', () => {
    for (const [texto, cep] of [
      [ARCO, '75008'],
      [DISHOOM, 'WC2H 9FB'],
    ] as const) {
      expect(escolher(texto, [cand(cep, { cep, estabelecimento: false, categoria: 'postcode' })]), cep).toBeNull();
      expect(escolher(texto, [cand([], { cep, estabelecimento: false })]), `${cep} sem nome`).toBeNull();
    }
  });

  it('C28: rua e o que não é estabelecimento só servem com o nome igual e se nada mais servir', () => {
    const rua = cand('Arco do Triunfo', { estabelecimento: false, categoria: 'highway' });
    const monumento = cand('Arc de Triomphe', { cep: '75008', categoria: 'tourism.sights' });
    expect(escolher(ARCO, [rua, monumento]), 'o estabelecimento passa na frente').toEqual(monumento);
    expect(escolher(ARCO, [rua])).toEqual(rua);
    expect(escolher(ARCO, [cand('Rua do Triunfo', { estabelecimento: false, cep: '75008' })])).toBeNull();
  });

  it('C28: vale a ordem recebida; lista vazia ou nada que sirva: null', () => {
    const [a, b] = [cand('Coliseu', { lat: 41.89 }), cand('Coliseu', { lat: 10.5 })];
    expect(escolher(COLISEU, [a, b])).toEqual(a);
    expect(escolher(COLISEU, [b, a])).toEqual(b);
    expect(escolher(COLISEU, [])).toBeNull();
    expect(escolher(COLISEU, [cand('Teatro Inventado', { cep: '00100' })])).toBeNull();
  });
});

describe('C28: escolherVizinho', () => {
  const MUSEU = { tourism: 'museum' };
  it('C28: o primeiro de nome igual ganha do mais perto cujas palavras só estão no nome', () => {
    const [parte, igual, longe] = [
      viz('Dishoom', { amenity: 'restaurant' }, 'N1'),
      viz(['X', 'DISHOOM Covent-Garden'], { amenity: 'restaurant' }, 'N2'),
      viz('Dishoom Covent Garden', { amenity: 'cafe' }, 'N3'),
    ];
    expect(escolherVizinho(['Dishoom Covent Garden'], [parte, igual, longe])).toEqual(igual);
    expect(escolherVizinho(['Dishoom Covent Garden'], [viz('Outro', MUSEU), parte])).toEqual(parte);
  });

  it('C28: serve o nome do candidato achado; vizinho sem tipo não conta; nada parecido: null', () => {
    const v = viz('British Museum', MUSEU);
    expect(escolherVizinho(['Museu Britânico', 'British Museum'], [v])).toEqual(v);
    expect(escolherVizinho(['Museu Britânico'], [viz('Museu Britânico', { amenity: 'bench' }), v])).toBeNull();
    expect(escolherVizinho(['Museu Britânico'], [])).toBeNull();
  });
});

describe('C28: tipoDoLugar', () => {
  it.each([
    ['museu', { tourism: ['museum', 'gallery'] }],
    ['restaurante', { amenity: ['restaurant', 'fast_food', 'food_court', 'bar', 'pub'] }],
    ['cafe', { amenity: ['cafe', 'ice_cream'], shop: ['pastry', 'bakery', 'coffee'] }],
    ['loja', { shop: ['clothes', 'books', 'supermarket'], amenity: ['marketplace'] }],
    ['hotel', { tourism: ['hotel', 'hostel', 'guest_house', 'apartment'] }],
    ['parque', { leisure: ['park', 'garden', 'nature_reserve'] }],
    [
      'atracao',
      {
        tourism: ['attraction', 'viewpoint', 'artwork', 'aquarium', 'zoo'],
        historic: ['monument', 'castle'],
        man_made: ['tower'],
        amenity: ['place_of_worship', 'theatre'],
        building: ['amphitheatre'],
      },
    ],
    [
      null,
      {
        amenity: ['bench', 'parking', 'bank'],
        highway: ['residential'],
        building: ['yes'],
        leisure: ['pitch'],
        man_made: ['bridge'],
      },
    ],
  ] as [string | null, Record<string, string[]>][])('C28: %s', (tipo, marcas) => {
    for (const [chave, valores] of Object.entries(marcas))
      for (const valor of valores) expect(tipoDoLugar({ [chave]: valor }), `${chave}=${valor}`).toBe(tipo);
  });

  it('C28: sem marcas: null; marcas que não dizem o tipo não atrapalham', () => {
    expect(tipoDoLugar({})).toBeNull();
    expect(tipoDoLugar({ name: 'Museu Inventado', 'addr:city': 'Lisboa', tourism: 'museum' })).toBe('museu');
  });
});

describe('C32: nenhum teste chama a Geoapify', () => {
  const ler = (arquivo: string) => readFileSync(arquivo, 'utf8');
  it('C32: os dois servidores dos testes de tela e o Vitest usam um endereço falso', () => {
    const { scripts } = JSON.parse(ler('package.json')) as { scripts: Record<string, string> };
    for (const nome of ['e2e:server', 'e2e:server:teste'])
      expect(scripts[nome], nome).toContain('--var GEOAPIFY_URL:http://localhost:8792');
    expect(ler('vitest.config.ts')).toMatch(/GEOAPIFY_URL: GEOAPIFY_FALSO/);
    expect(ler('vitest.config.ts')).toContain("'http://geoapify.falso.test'");
  });

  it('Interface: o endereço europeu nos dois ambientes, e a chave só como segredo', () => {
    const config = ler('wrangler.jsonc');
    expect(config.match(/"GEOAPIFY_URL":\s*"https:\/\/api-eu\.geoapify\.com"/g)).toHaveLength(2);
    expect(config).not.toMatch(/"GEOAPIFY_KEY"\s*:/);
  });
});
