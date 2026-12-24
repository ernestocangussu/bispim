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

// F10, PR 3, C28 e C35: as seis funções puras da Interface, e a configuração que mantém os testes longe da Geoapify (C32).
// A amostra gravada (56 lugares e 12 filiais) está em tests/scripts/f10-ponto-amostra.test.ts.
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

/** F12 (P298): a trava de filiais dá o mesmo resultado com o endereço recusado ou sem o pedido dele. */
const semEComRecusa = (nome: string, cep: string | null, candidatos: Candidato[]) => {
  const r = escolherCandidato(nome, cep, candidatos, true);
  expect(escolherCandidato(nome, cep, candidatos, false), 'sem o endereço recusado').toEqual(r);
  return r;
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
    expect(partesDoTexto('Café Exemplo, Lisboa')).toEqual({
      nome: 'Café Exemplo',
      cidade: 'Lisboa',
      cep: null,
      endereco: null,
    });
  });

  it('Borda: sem vírgula: cidade vazia e CEP null; sem CEP: null', () => {
    expect(partesDoTexto('Museu Inventado')).toEqual({
      nome: 'Museu Inventado',
      cidade: '',
      cep: null,
      endereco: null,
    });
    expect(partesDoTexto('Café Exemplo, Rua Fictícia 10, Lisboa, Portugal')).toEqual({
      nome: 'Café Exemplo',
      cidade: 'Lisboa',
      cep: null,
      endereco: null,
    });
  });

  it('C28 (P277): endereco: tudo depois da primeira vírgula, com o país, quando há CEP e número fora dele', () => {
    for (const [texto, endereco] of [
      [DISHOOM, "12 Upper St Martin's Ln, London WC2H 9FB, Reino Unido"],
      [COLISEU, 'Piazza del Colosseo, 1, 00184 Roma RM, Itália'],
      [PORTUGAL, 'Rua Fictícia 10, 1000-001 Lisboa, Portugal'],
      [
        'Museu Inventado, Rua Fictícia, 10 - Centro, Rio de Janeiro - RJ, 20000-001, Brasil',
        'Rua Fictícia, 10 - Centro, Rio de Janeiro - RJ, 20000-001, Brasil',
      ],
      ['Café Exemplo, Rua Fictícia 1 H, 1000-001 Lisboa, Portugal', 'Rua Fictícia 1 H, 1000-001 Lisboa, Portugal'],
      // F12 (P291): o CEP sai só do trecho da cidade; escrito também na rua, ali ele conta como número.
      [
        'Museu Inventado, Praça Fictícia 1000-001, 1000-001 Lisboa, Portugal',
        'Praça Fictícia 1000-001, 1000-001 Lisboa, Portugal',
      ],
    ] as const)
      expect(partesDoTexto(texto).endereco, texto).toBe(endereco);
  });

  it('C28 (P277): endereco null: sem número, número só no CEP ou só no nome, sem CEP, sem vírgula', () => {
    for (const texto of [
      BRITANICO,
      LUXEMBURGO,
      CRISTO,
      'Museu Inventado, Rua Fictícia s/nº, 1000-001 Lisboa, Portugal',
      'Museu 25, Rua Fictícia, 1000-001 Lisboa, Portugal',
      'Museu Inventado, Rua Fictícia 10, Lisboa, Portugal',
      'Museu Inventado 10',
    ])
      expect(partesDoTexto(texto).endereco, texto).toBeNull();
  });
});

describe('C28 (P277): escolherEndereco', () => {
  type CandidatoEndereco = Parameters<typeof escolherEndereco>[2][number];
  const end = (numero: string | null, extra: Partial<CandidatoEndereco> = {}): CandidatoEndereco => ({
    edificio: true,
    numero,
    rua: null,
    cep: '1000-001',
    lat: 1.5,
    lng: 2.5,
    ...extra,
  });
  const rua = (numero: string) => `Rua Fictícia ${numero}, 1000-001 Lisboa, Portugal`;
  const aceita = (endereco: string, numero: string | null, cep = '1000-001') =>
    escolherEndereco(endereco, cep, [end(numero, { cep })]) !== null;

  it('C28: edifício com o mesmo CEP e o mesmo número: aceito, e devolvido como veio', () => {
    const certo = end('10');
    expect(escolherEndereco(rua('10'), '1000-001', [certo])).toEqual(certo);
  });

  it('C28: o CEP é comparado sem espaço nem hífen; outro CEP: null', () => {
    const [pt, uk] = [end('10', { cep: '1000001' }), end('12', { cep: 'WC2H9FB' })];
    expect(escolherEndereco(rua('10'), '1000-001', [pt])).toEqual(pt);
    expect(escolherEndereco(partesDoTexto(DISHOOM).endereco!, 'WC2H 9FB', [uk])).toEqual(uk);
    expect(escolherEndereco(rua('10'), '1000-001', [end('10', { cep: '1000-002' })])).toBeNull();
  });

  it.each([
    ['49-51', '50', true],
    ['49-51', '49', true],
    ['49-51', '51', true],
    ['49-51', '52', false],
    ['49-51', '48', false],
    ['197', '197-199', true],
    ['198', '197-199', true],
    ['200', '197-199', false],
    ['17', '17-18', true],
    ['17-19', '18-22', true],
    ['17-19', '20-22', false],
  ])('C28: faixa: "%s" no texto e "%s" no resultado: %s', (texto, numero, esperado) => {
    expect(aceita(rua(texto), numero)).toBe(esperado);
  });

  it.each([
    ['12A', '12', true],
    ['12', '12A', true],
    ['12A', '12B', true],
    ['12A', '13A', false],
    ['1 H', '1', true],
    ['1', '10', false],
    ['10', '101', false],
    ['101', '10', false],
  ])('C28: letra e número inteiro: "%s" no texto e "%s" no resultado: %s', (texto, numero, esperado) => {
    expect(aceita(rua(texto), numero)).toBe(esperado);
  });

  it('C28: número que só existe no CEP não conta, nem como faixa', () => {
    for (const numero of ['1000', '1', '001', '500', '1000-001'])
      expect(aceita('Praça Fictícia, 1000-001 Lisboa, Portugal', numero), numero).toBe(false);
    for (const numero of ['2', '9'])
      expect(aceita('Rua Fictícia, London WC2H 9FB, Reino Unido', numero, 'WC2H 9FB'), numero).toBe(false);
    expect(aceita('Rua Fictícia, 75006 Paris, França', '75006', '75006')).toBe(false);
    // Com número de rua, o do CEP continua sem contar.
    expect(aceita(rua('10'), '1000')).toBe(false);
  });

  it('C28: sem número ou sem CEP, de um lado ou do outro: null', () => {
    expect(escolherEndereco(rua('10'), '1000-001', [end(null)])).toBeNull();
    expect(escolherEndereco('Rua Fictícia, 1000-001 Lisboa, Portugal', '1000-001', [end('10')])).toBeNull();
    expect(escolherEndereco(rua('10'), '1000-001', [end('10', { cep: null })])).toBeNull();
    expect(escolherEndereco(rua('10'), null, [end('10')])).toBeNull();
    expect(escolherEndereco('Rua Fictícia 10, Lisboa, Portugal', null, [end('10', { cep: null })])).toBeNull();
  });

  it('C28: o que não é edifício nem estabelecimento não serve; vale o primeiro que serve; lista vazia: null', () => {
    const naoEdificio = end('10', { edificio: false });
    expect(escolherEndereco(rua('10'), '1000-001', [naoEdificio])).toBeNull();
    const [a, b] = [end('10', { lat: 3.5 }), end('10', { lat: 4.5 })];
    expect(escolherEndereco(rua('10'), '1000-001', [naoEdificio, end('11'), a, b])).toEqual(a);
    expect(escolherEndereco(rua('10'), '1000-001', [])).toBeNull();
  });
});

describe('C16 (F12): a rua, o CEP repetido e o CEP com "L-"', () => {
  const [CEP, FIM] = ['1000-001', '1000-001 Lisboa, Portugal'];
  const servir = (pedida: string, devolvida: string | null) => {
    const c = { edificio: true, numero: '10', rua: devolvida, cep: CEP, lat: 1.5, lng: 2.5 };
    const r = escolherEndereco(`${pedida} 10, ${FIM}`, CEP, [c]);
    if (r) expect(r).toEqual(c);
    return r !== null;
  };

  it.each([
    ['Rua Fictícia', 'Rua Fictícia', true],
    ['Rua Fictícia', null, true],
    // O exemplo da spec: a palavra que sobra na rua devolvida recusa.
    ['Rue Neuve', 'Rue Terre-Neuve', false],
    ['Rua Fictícia', 'Rua Inventada', false],
    ['Rua Fictícia', 'Rua Fictícia Nova', false],
    // Acento, maiúscula, tipo da rua e abreviação não contam.
    ['Av. Ficticia', 'AVENIDA FICTÍCIA', true],
    ['R. Fictícia', 'Rua Fictícia', true],
    ['Inventada Street', 'Inventada St', true],
    ['Via Fittizia', 'Fittizia', true],
    // A ordem das palavras e a palavra a mais no pedido não importam.
    ['Rua Doutor João Fictício', 'Rua João Fictício', true],
    // 5 letras ou mais: serve contida em outra, dos dois lados.
    ['Tauentzienstr.', 'Tauentzienstraße', true],
    ['Tauentzienstraße', 'Tauentzienstr', true],
    ['Rua Marte', 'Rua Mar', false],
  ])('C16: pedido "%s", devolvida "%s": %s', (pedida, devolvida, serve) => {
    expect(servir(pedida, devolvida)).toBe(serve);
  });

  it('C16: a primeira com a rua trocada não impede a seguinte, com a certa', () => {
    const c = { edificio: true, numero: '10', cep: CEP, lat: 1.5, lng: 2.5 };
    const [trocada, certa] = [
      { ...c, rua: 'Rua Trocada' },
      { ...c, rua: 'Rua Fictícia', lat: 3.5 },
    ];
    expect(escolherEndereco(`Rua Fictícia 10, ${FIM}`, CEP, [trocada, certa])).toEqual(certa);
  });

  it('C16 (P291): "Rue Neuve 1000, 1000 Bruxelles": o número é 1000, e o CEP também', () => {
    const { cep, cidade, endereco } = partesDoTexto('Loja Exemplo, Rue Neuve 1000, 1000 Bruxelles, Bélgica');
    expect({ cep, cidade, endereco }).toEqual({
      cep: '1000',
      cidade: '1000 Bruxelles',
      endereco: 'Rue Neuve 1000, 1000 Bruxelles, Bélgica',
    });
    const predio = (numero: string) => ({ edificio: true, numero, rua: 'Rue Neuve', cep: '1000', lat: 1.5, lng: 2.5 });
    expect(escolherEndereco(endereco!, cep, [predio('17'), predio('1000')])).toEqual(predio('1000'));
    expect(escolherEndereco(endereco!, cep, [predio('17')])).toBeNull();
    // Controle: sem número na rua, o CEP não vira número.
    expect(partesDoTexto('Loja Exemplo, Rue Neuve, 1000 Bruxelles, Bélgica')).toMatchObject({
      cep: '1000',
      endereco: null,
    });
  });

  it('C16 (P293): "L-1234 Cidade": o CEP é 1234, e o endereço é pedido', () => {
    const { nome, cep, endereco } = partesDoTexto('Café Exemplo, Rua Exemplo 12, L-1234 Cidade, País Inventado');
    expect([nome, cep]).toEqual(['Café Exemplo', '1234']);
    expect(endereco).toMatch(/^Rua Exemplo 12, .*1234 Cidade, País Inventado$/);
    const predio = { edificio: true, numero: '12', rua: 'Rua Exemplo', lat: 1.5, lng: 2.5 };
    expect(escolherEndereco(endereco!, cep, [{ ...predio, cep: '1234' }])).not.toBeNull();
    expect(escolherEndereco(endereco!, cep, [{ ...predio, cep: '1235' }])).toBeNull();
    expect(partesDoTexto('Café Exemplo, Rua Exemplo, L-1234 Cidade, País Inventado').endereco).toBeNull();
  });
});

describe('C16 (P342): a resposta do serviço com o CEP "L-1234" ou "1234"', () => {
  const { nome, cep, endereco } = partesDoTexto(
    'Bistrô Exemplo Central, Rua Exemplo 12, L-1234 Cidade, País Inventado',
  );
  const predio = (doServico: string) => ({
    edificio: true,
    numero: '12',
    rua: 'Rua Exemplo',
    cep: doServico,
    lat: 1.5,
    lng: 2.5,
  });
  /** Nome só contido no pedido: serve apenas com o CEP batendo. */
  const contido = (doServico: string) => cand('Bistrô Exemplo', { cep: doServico, categoria: 'catering' });
  /** Duas filiais distantes de nome igual: serve a única do CEP pedido. */
  const filiais = (doServico: string) => [
    cand(nome, { cep: '9999', lat: 1.5 }),
    cand(nome, { cep: doServico, lat: 1.6 }),
  ];

  it.each([
    ['L-1234', true],
    ['1234', true],
    ['L-1235', false],
  ])('C16 (P342): escolherEndereco, pedido "1234", resposta "%s": aceita: %s', (doServico, serve) => {
    expect(cep).toBe('1234');
    const p = predio(doServico);
    expect(escolherEndereco(endereco!, cep, [p])).toEqual(serve ? p : null);
  });

  it.each([
    ['L-1234', true],
    ['1234', true],
    ['L-1235', false],
  ])('C16 (P342): escolherCandidato, nome contido, pedido "1234", resposta "%s": aceita: %s', (doServico, serve) => {
    const c = contido(doServico);
    expect(semEComRecusa(nome, cep, [c])).toEqual(serve ? c : null);
  });

  it.each([
    ['L-1234', true],
    ['1234', true],
    ['L-1235', false],
  ])('C16 (P342): escolherCandidato, filiais, pedido "1234", resposta "%s": aceita: %s', (doServico, serve) => {
    const lista = filiais(doServico);
    expect(semEComRecusa(nome, cep, lista)).toEqual(serve ? lista[1] : null);
  });

  it.each([
    ['L-1234', false],
    ['1234', false],
    ['1235', true],
  ])('C16 (P347): o CEP "L-1234" sozinho não serve como nome, resposta "%s": aceita: %s', (doServico, serve) => {
    const c = cand('L-1234', { cep: doServico, estabelecimento: false, categoria: 'building' });
    expect(semEComRecusa('L-1234', '1234', [c])).toEqual(serve ? c : null);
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

  it('C28 (P273): só o CEP bate e a categoria veio vazia: a trava de tipo recusa', () => {
    const vazia = cand('Coisa', { cep: '75006', categoria: '' });
    for (const nome of ['Museu', 'Jardim', 'Parque', 'Igreja', 'Catedral', 'Basílica'])
      expect(escolherCandidato(`${nome} Inventado`, '75006', [vazia]), nome).toBeNull();
    // Controles: sem palavra de tipo, ou com o nome igual, a categoria vazia serve.
    expect(escolherCandidato('Coisa Inventada', '75006', [vazia])).toEqual(vazia);
    const igual = cand('Museu Inventado', { cep: '75006', categoria: '' });
    expect(escolherCandidato('Museu Inventado', '75006', [vazia, igual])).toEqual(igual);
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
    // O mesmo lugar repetido, a uns 110 m; a mais de 150 m seriam filiais, e nenhuma serve (F12, P298).
    const [a, b] = [cand('Coliseu', { lat: 41.89 }), cand('Coliseu', { lat: 41.891 })];
    expect(escolher(COLISEU, [a, b])).toEqual(a);
    expect(escolher(COLISEU, [b, a])).toEqual(b);
    expect(escolher(COLISEU, [a, cand('Coliseu', { lat: 10.5 })])).toBeNull();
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

/** As palavras que, sozinhas, não valem como começo do pedido (Interface, P283). */
const GENERICAS =
  'torre museu hotel cafe restaurante igreja catedral parque jardim mercado loja bar casa palacio basilica estacao ponte praca galeria livraria tower museum park garden market church house palace station bridge square gallery bookshop cathedral restaurant shop the';

/** [pedido, nome do achado, serve?]: vale igual para o nome no raio e para os vizinhos. */
const NOMES: [string, string, boolean][] = [
  ['Dishoom Covent Garden', 'Dishoom', true],
  ['Dishoom Covent Garden', 'DISHOOM Covent', true],
  ['Museu Inventado', 'museu inventado', true],
  ['Café do Museu Britânico', 'Museu Britânico', false],
  ['Torre de Londres', 'Torre', false],
  ['Casa de Anne Frank', 'Casa', false],
  // Duas palavras genéricas não são "uma só palavra".
  ['Museu Casa Inventada', 'Museu Casa', true],
  // Palavra inteira: "Merc" não começa "Merci Paris", nem "Merci" começa "Mercinor".
  ['Merci Paris', 'Merc', false],
  ['Mercinor', 'Merci', false],
  // O achado mais comprido que o pedido não é o começo dele.
  ['Dishoom', 'Dishoom Covent Garden', false],
  // O nome igual serve mesmo quando é genérico.
  ['Torre', 'Torre', true],
  ['Dishoom Covent Garden', '', false],
  ['Dishoom Covent Garden', '---', false],
];

describe('C35 (P283): o nome do achado no raio e do vizinho', () => {
  type NoRaio = Parameters<typeof escolherNoRaio>[1][number];
  const raio = (nomes: string | string[], id = 'a', estabelecimento = true): NoRaio => ({
    nomes: [nomes].flat(),
    estabelecimento,
    id,
  });
  const BAR = { amenity: 'bar' };

  it.each(NOMES)('C35: pedido "%s", achado "%s": %s', (pedido, achado, serve) => {
    const [r, v] = [raio(achado), viz(achado, BAR)];
    expect(escolherNoRaio(pedido, [r]), 'no raio').toEqual(serve ? r : null);
    expect(escolherVizinho([pedido], [v]), 'vizinho').toEqual(serve ? v : null);
  });

  it('C35: nenhuma palavra genérica sozinha vale como começo, nem com acento ou maiúscula', () => {
    for (const p of [...GENERICAS.split(' '), 'Café', 'PALÁCIO', 'Praça', 'Estação', 'Basílica']) {
      expect(escolherNoRaio(`${p} Inventado`, [raio(p)]), p).toBeNull();
      expect(escolherVizinho([`${p} Inventado`], [viz(p, BAR)]), p).toBeNull();
    }
  });

  it('C35: escolherNoRaio: o nome igual, em qualquer idioma, ganha do começo; depois, a ordem recebida', () => {
    const [comeco, igual, outroIgual] = [
      raio('Museu Britânico', 'a'),
      raio(['British Museum Shop', 'Museu Britânico de Londres'], 'b'),
      raio('Museu Britânico de Londres', 'c'),
    ];
    const pedido = 'Museu Britânico de Londres';
    expect(escolherNoRaio(pedido, [comeco, igual, outroIgual])).toEqual(igual);
    expect(escolherNoRaio(pedido, [raio('Outro', 'x'), comeco, raio('Museu Britânico de', 'y')])).toEqual(comeco);
  });

  it('C35: escolherNoRaio: só estabelecimento conta, mesmo com o nome igual; lista vazia: null', () => {
    const bairro = raio('Dishoom Covent Garden', 'a', false);
    const certo = raio('Dishoom', 'b');
    expect(escolherNoRaio('Dishoom Covent Garden', [bairro])).toBeNull();
    expect(escolherNoRaio('Dishoom Covent Garden', [bairro, certo])).toEqual(certo);
    expect(escolherNoRaio('Dishoom Covent Garden', [])).toBeNull();
  });
});

describe('C35 (P283): escolherCandidato depois do endereço recusado', () => {
  const [NOME, CEP] = ['Loja Exemplo', '1000-001'];
  const outro = (cep: string | null, nome = NOME, lat = 1.5) => cand(nome, { cep, lat });
  /** Outra filial, a mais de 1 km da primeira: até 150 m seria o mesmo lugar repetido (C39). */
  const longe = (cep: string | null, n = 1) => outro(cep, NOME, 1.5 + n / 100);
  it('C35 e P298: vários com o nome igual e outro CEP: nenhum serve, com o endereço recusado ou não', () => {
    const [a, b] = [outro('1000-002'), longe('1000-003')];
    expect(escolherCandidato(NOME, CEP, [a, b], true)).toBeNull();
    expect(escolherCandidato(NOME, CEP, [a, b], false)).toBeNull();
    expect(escolherCandidato(NOME, CEP, [a, b])).toBeNull();
    expect(escolherCandidato(NOME, CEP, [a, longe(null)], true), 'um deles sem CEP').toBeNull();
  });

  it('C35: o único com o nome igual serve, com outro CEP ou sem CEP, em qualquer idioma', () => {
    for (const unico of [outro('1000-002'), outro(null), cand(['Example Shop', 'LOJA exemplo'], { cep: '1000-002' })])
      expect(escolherCandidato(NOME, CEP, [outro('1000-009', 'Teatro'), unico], true)).toEqual(unico);
  });

  it('C35: com o mesmo CEP, nada muda: serve mesmo havendo outros com o nome igual', () => {
    const certo = longe('1000-001');
    expect(escolherCandidato(NOME, CEP, [outro('1000-002'), certo, longe('1000-003', 2)], true)).toEqual(certo);
    const soCep = cand('Coisa', { cep: CEP, categoria: 'commercial' });
    expect(escolherCandidato(NOME, CEP, [soCep], true)).toEqual(soCep);
  });

  it('C35: outro CEP e nome só contido no pedido: recusado', () => {
    expect(escolherCandidato(NOME, CEP, [cand('Exemplo', { cep: '1000-002' })], true)).toBeNull();
  });
});

describe('C39 (P289): partesDoTexto e os formatos de CEP', () => {
  const partes = (cidade: string, pais = 'País Inventado') =>
    partesDoTexto(`Café Exemplo, Rua Fictícia 10, ${cidade}, ${pais}`);

  it.each([
    ['Reino Unido', 'Cidade Inventada AB1 2CD', 'AB1 2CD'],
    ['Portugal', '1000-001 Cidade Inventada', '1000-001'],
    ['Brasil', 'Cidade Inventada - XX, 20000-001', '20000-001'],
    ['5 dígitos', '12345 Cidade Inventada', '12345'],
    ['Holanda, com espaço', '1234 AB Cidade Inventada', '1234 AB'],
    ['Holanda, sem espaço', '1234AB Cidade Inventada', '1234AB'],
    ['Suécia e Tchéquia', '123 45 Cidade Inventada', '123 45'],
    ['Tchéquia, com o número do bairro', '123 45 Cidade 1', '123 45'],
    ['Grécia, no fim', 'Cidade Inventada 123 45', '123 45'],
    ['Polônia', '12-345 Cidade Inventada', '12-345'],
    ['4 dígitos', '1234 Cidade Inventada', '1234'],
  ])('C39: %s: "%s": o CEP é "%s", e fica na cidade e no endereço', (_, cidade, cep) => {
    const r = partes(cidade);
    expect(r).toMatchObject({ nome: 'Café Exemplo', cep, endereco: `Rua Fictícia 10, ${cidade}, País Inventado` });
    expect(r.cidade.replace(',', '')).toBe(cidade.replace(',', ''));
  });

  it.each([
    ['depois da cidade', 'Cidade Inventada 1234'],
    ['no meio do trecho', 'Cidade 1234 Inventada'],
    ['seguidos de número', '1234 5 Cidade Inventada'],
    ['seguidos de outros 4 dígitos', '1234 5678 Cidade Inventada'],
    ['sem espaço depois', '1234-Cidade Inventada'],
    ['num pedaço só deles, depois da cidade', 'Cidade Inventada, 1234'],
    ['no trecho da rua', 'Rua Fictícia 1234, Cidade Inventada'],
    ['no começo do trecho da rua', '1234 Rua Fictícia, Cidade Inventada'],
  ])('C39: 4 dígitos %s não são CEP: "%s"', (_, cidade) => {
    expect(partes(cidade)).toMatchObject({ cep: null, endereco: null });
  });

  it('C39: 4 dígitos no nome ou no país não são CEP', () => {
    expect(partesDoTexto('1234 Café, Rua Fictícia 10, Cidade Inventada, País').cep).toBeNull();
    expect(partes('Cidade Inventada', '1234 País').cep).toBeNull();
  });

  it.each([
    ['num pedaço só dele', 'Rua Fictícia 10, Dublin 2, D02 X123', 'Dublin 2', 'Rua Fictícia 10, Dublin 2'],
    ['num pedaço só dele, sem espaço', 'Rua Fictícia 10, Dublin 2, D02X123', 'Dublin 2', 'Rua Fictícia 10, Dublin 2'],
    ['depois da cidade', 'Rua Fictícia 10, Dublin D02 X123', 'Dublin', 'Rua Fictícia 10, Dublin'],
    ['depois da cidade, sem espaço', 'Rua Fictícia 10, Dublin D02X123', 'Dublin', 'Rua Fictícia 10, Dublin'],
    ['antes da cidade', 'Rua Fictícia 10, D02 X123 Dublin', 'Dublin', 'Rua Fictícia 10, Dublin'],
  ])('C39: Irlanda, o código %s sai de cidade e endereco, e fica em cep', (_, resto, cidade, endereco) => {
    const r = partesDoTexto(`Café Exemplo, ${resto}, Irlanda`);
    expect({ ...r, cep: r.cep?.replace(' ', '') }).toEqual({
      nome: 'Café Exemplo',
      cidade,
      cep: 'D02X123',
      endereco: `${endereco}, Irlanda`,
    });
  });

  it('C39: Irlanda: o código continua servindo para conferir o endereço e o nome', () => {
    const { nome, cep, endereco } = partesDoTexto('Café Exemplo, Rua Fictícia 10, Dublin 2, D02 X123, Irlanda');
    const predio = { edificio: true, numero: '10', rua: null, lat: 1.5, lng: 2.5 };
    const certo = { ...predio, cep: 'D02X123' };
    expect(escolherEndereco(endereco!, cep, [certo])).toEqual(certo);
    expect(escolherEndereco(endereco!, cep, [{ ...predio, cep: 'D02 X124' }])).toBeNull();
    const cafe = cand('Coisa', { cep: 'D02 X123', categoria: 'catering' });
    expect(escolherCandidato(nome, cep, [cafe], true)).toEqual(cafe);
  });
});

describe('C39 (P289): escolherCandidato com texto sem CEP', () => {
  it.each(NOMES)('C39: pedido "%s", achado "%s": %s', (pedido, achado, serve) => {
    const c = cand(achado, { cep: '1000-001' });
    expect(escolherCandidato(pedido, null, [c])).toEqual(serve ? c : null);
  });

  it('C39: nenhuma palavra genérica sozinha serve', () => {
    for (const p of GENERICAS.split(' ')) expect(escolherCandidato(`${p} Inventado`, null, [cand(p)]), p).toBeNull();
  });

  it('C39: o nome igual ganha do contido que vem antes; sem igual, o primeiro que começa o pedido', () => {
    const pedido = 'Dishoom Covent Garden';
    const [meio, comeco, outroComeco, igual, outroIgual] = [
      cand('Covent Garden', { lat: 1 }),
      cand('Dishoom', { lat: 2 }),
      cand('Dishoom Covent', { lat: 3 }),
      cand(['Outro', 'DISHOOM Covent-Garden'], { lat: 4 }),
      // O mesmo lugar repetido, a uns 110 m do anterior.
      cand(pedido, { lat: 4.001 }),
    ];
    expect(escolherCandidato(pedido, null, [meio, comeco, outroComeco, igual, outroIgual])).toEqual(igual);
    expect(
      escolherCandidato(pedido, null, [meio, comeco, igual, cand(pedido, { lat: 5 })]),
      'dois iguais distantes são filiais (P298)',
    ).toBeNull();
    expect(escolherCandidato(pedido, null, [meio, comeco, outroComeco])).toEqual(comeco);
    expect(escolherCandidato(pedido, null, [meio])).toBeNull();
  });

  it('C39: a rua de nome igual só serve se nenhum estabelecimento servir, e só com o nome igual', () => {
    const rua = (nome: string) => cand(nome, { estabelecimento: false });
    const [parque, comeco] = [cand('Parque Inventado Sul'), cand('Parque Inventado')];
    const pedido = 'Parque Inventado Sul';
    expect(escolherCandidato(pedido, null, [rua(pedido), parque])).toEqual(parque);
    expect(escolherCandidato(pedido, null, [rua(pedido), comeco])).toEqual(comeco);
    expect(escolherCandidato(pedido, null, [rua(pedido)])).toEqual(rua(pedido));
    expect(escolherCandidato(pedido, null, [rua('Parque Inventado')])).toBeNull();
  });
});

describe('C39 (P289): repetidos depois do endereço recusado', () => {
  const [NOME, CEP] = ['Loja Exemplo', '1000-001'];
  const [LAT, LNG] = [60, 10];
  /** A tantos metros ao norte e a leste da origem. A 60 graus, um grau de longitude é metade de um de latitude. */
  const em = (norte: number, leste: number, cep: string | null = '1000-002', nome = NOME) =>
    cand(nome, { cep, lat: LAT + norte / 111_195, lng: LNG + leste / (111_195 * Math.cos((LAT * Math.PI) / 180)) });
  const escolhido = (...c: Candidato[]) => semEComRecusa(NOME, CEP, c);

  it.each([
    [0, 0, true],
    [145, 0, true],
    [-145, 0, true],
    [0, 145, true],
    [100, 100, true],
    [155, 0, false],
    [0, 155, false],
    [0, -155, false],
    [115, 115, false],
  ])('C39: dois iguais, o segundo a %i m ao norte e %i m a leste: serve o primeiro: %s', (norte, leste, serve) => {
    const [a, b] = [em(0, 0), em(norte, leste, '1000-003')];
    expect(escolhido(a, b)).toEqual(serve ? a : null);
    expect(escolhido(b, a), 'na ordem inversa').toEqual(serve ? b : null);
  });

  it('C39: a distância conta do primeiro da lista, e basta um longe para recusar', () => {
    const [a, b, c] = [em(0, 0), em(100, 0), em(200, 0)];
    expect(escolhido(a, b, c)).toBeNull();
    expect(escolhido(b, a, c)).toEqual(b);
  });

  it('C39: serve o primeiro, mesmo que o repetido perto dele tenha o CEP certo; outro nome não atrapalha', () => {
    const [a, certo] = [em(0, 0), em(100, 0, CEP)];
    expect(escolhido(a, certo)).toEqual(a);
    expect(escolhido(em(5000, 0, '1000-009', 'Teatro'), a, em(50, 0, null))).toEqual(a);
  });
});

describe('C40 (P284): filiais de nome igual depois do endereço recusado', () => {
  const [NOME, CEP] = ['Loja Exemplo', '1000-001'];
  /** Uma filial a tantos metros da origem. */
  const filial = (metros: number, cep: string | null, extra: Partial<Candidato> = {}) =>
    cand(NOME, { cep, lat: 1.5 + metros / 111_195, ...extra });
  const escolhido = (...c: Candidato[]) => semEComRecusa(NOME, CEP, c);
  const OUTRAS = [filial(0, '1000-002'), filial(3000, '1000-003'), filial(6000, null)];
  /** Outro lugar, no CEP pedido: sozinho, serviria pelo CEP. */
  const vizinho = cand('Coisa', { cep: CEP, categoria: 'commercial', lat: 1.6 });

  it('C40: duas com o CEP pedido, distantes: nenhuma, sozinhas ou entre outras', () => {
    const [a, b] = [filial(1000, CEP), filial(2000, CEP)];
    expect(escolhido(a, b)).toBeNull();
    expect(escolhido(b, a)).toBeNull();
    expect(escolhido(OUTRAS[0]!, a, OUTRAS[1]!, b)).toBeNull();
    expect(escolhido(vizinho, a, b), 'nem outro lugar do mesmo CEP').toBeNull();
  });

  it.each([0, 1, 2, 3])('C40: uma só com o CEP pedido, na posição %i: serve ela', (posicao) => {
    const certa = filial(1000, CEP);
    expect(escolhido(...OUTRAS.toSpliced(posicao, 0, certa))).toEqual(certa);
  });

  it('C40: outro lugar do mesmo CEP não passa na frente da filial', () => {
    expect(escolhido(vizinho), 'controle: sozinho, ele serve').toEqual(vizinho);
    const certa = filial(1000, CEP);
    expect(escolhido(vizinho, OUTRAS[0]!, certa)).toEqual(certa);
    expect(escolhido(OUTRAS[0]!, vizinho, certa)).toEqual(certa);
    const semEstabelecimento = filial(1000, CEP, { estabelecimento: false });
    expect(escolhido(OUTRAS[0]!, semEstabelecimento, vizinho)).toEqual(semEstabelecimento);
  });

  it('C40: duas com o CEP pedido a até 150 m: serve a primeira delas; a mais de 150 m, nenhuma', () => {
    const [a, perto, longe] = [filial(1000, CEP), filial(1145, CEP), filial(1155, CEP)];
    expect(escolhido(OUTRAS[0]!, a, perto)).toEqual(a);
    expect(escolhido(OUTRAS[0]!, perto, a)).toEqual(perto);
    expect(escolhido(OUTRAS[0]!, a, longe)).toBeNull();
  });

  it('C40: nenhuma com o CEP pedido: null, mesmo com outro lugar do CEP pedido na lista', () => {
    expect(escolhido(...OUTRAS)).toBeNull();
    expect(escolhido(vizinho, ...OUTRAS)).toBeNull();
    expect(escolhido(...OUTRAS, vizinho)).toBeNull();
  });

  it('C16 e P298: sem o endereço recusado, a mesma regra: a única do CEP pedido, ou nenhuma', () => {
    const [a, b] = [filial(1000, CEP), filial(2000, CEP)];
    for (const [lista, certa] of [
      [[a, b], null],
      [[OUTRAS[0]!, a], a],
      [OUTRAS, null],
      [[vizinho, OUTRAS[0]!, a], a],
    ] as const) {
      expect(escolherCandidato(NOME, CEP, [...lista])).toEqual(certa);
      expect(escolherCandidato(NOME, CEP, [...lista], false)).toEqual(certa);
    }
    // Texto sem CEP: filiais distantes, nenhuma; uma só, serve.
    expect(escolherCandidato(NOME, null, [a, b])).toBeNull();
    expect(escolherCandidato(NOME, null, [a])).toEqual(a);
  });

  it('P295: duas repetidas no CEP pedido, a primeira sem ser estabelecimento: serve o estabelecimento', () => {
    const [via, loja] = [filial(1000, CEP, { estabelecimento: false, categoria: 'highway' }), filial(1100, CEP)];
    for (const recusado of [true, false])
      for (const lista of [
        [via, loja],
        [loja, via],
      ])
        expect(escolherCandidato(NOME, CEP, lista, recusado)).toEqual(loja);
  });
});

describe('C41 (P296): CEP de 4 dígitos não basta sozinho', () => {
  const PEDIDO = 'Bistrô Inventado Central';
  const loja = (nome: string, cep: string | null, lat = 1.5) => cand(nome, { cep, categoria: 'commercial', lat });

  it.each([false, true])('C41: outro nome com o mesmo CEP: null (endereço recusado: %s)', (recusado) => {
    const { nome, cep } = partesDoTexto(`${PEDIDO}, 1000 Bruxelles, Bélgica`);
    expect(cep).toBe('1000');
    expect(escolherCandidato(nome, cep, [loja('Coisa', '1000')], recusado)).toBeNull();
    expect(escolherCandidato(nome, cep, [loja('Coisa', '1000'), loja('Outra', '1000', 1.6)], recusado)).toBeNull();
    // O tipo combinar não basta: o CEP continua sendo o único sinal.
    const museu = cand('Museu Fictício', { cep: '1000', categoria: 'entertainment.museum' });
    expect(escolherCandidato('Museu Inventado', cep, [museu], recusado)).toBeNull();
  });

  it.each([false, true])('C41: nome igual serve, mesmo depois de outro lugar do CEP (recusado: %s)', (recusado) => {
    const igual = loja('BISTRO inventado central', '1000', 1.6);
    expect(escolherCandidato(PEDIDO, '1000', [igual], recusado)).toEqual(igual);
    expect(escolherCandidato(PEDIDO, '1000', [loja('Coisa', '1000'), igual], recusado)).toEqual(igual);
  });

  it.each([false, true])('C41: nome contido no pedido serve só com o CEP batendo (recusado: %s)', (recusado) => {
    const contido = loja('Bistrô Inventado', '1000', 1.6);
    expect(escolherCandidato(PEDIDO, '1000', [contido], recusado)).toEqual(contido);
    expect(escolherCandidato(PEDIDO, '1000', [loja('Coisa', '1000'), contido], recusado)).toEqual(contido);
    for (const cep of ['1001', null])
      expect(escolherCandidato(PEDIDO, '1000', [loja('Bistrô Inventado', cep)], recusado), `${cep}`).toBeNull();
  });

  it.each(['1012 JS', '1990-005', '75009'])('C41: controle: "%s" continua servindo só pelo CEP', (cep) => {
    const outro = loja('Coisa', cep);
    for (const recusado of [false, true])
      expect(escolherCandidato(PEDIDO, cep, [outro], recusado), `recusado: ${recusado}`).toEqual(outro);
  });
});

describe('C42 (P297): rua ou parada de nome igual não é filial', () => {
  const [NOME, CEP] = ['Loja Exemplo', '1000-001'];
  /** Um lugar de nome igual a tantos metros da origem. */
  const filial = (metros: number, cep: string | null, extra: Partial<Candidato> = {}) =>
    cand(NOME, { cep, lat: 1.5 + metros / 111_195, categoria: 'commercial', ...extra });
  const nasDuasOrdens = (a: Candidato, b: Candidato) =>
    [
      [a, b],
      [b, a],
    ].map((lista) => semEComRecusa(NOME, CEP, lista));

  const VIAS: [string, Partial<Candidato>][] = [
    ['parada cadastrada como estabelecimento', { categoria: 'public_transport.bus' }],
    ['rua', { estabelecimento: false, categoria: 'highway' }],
    ['bairro', { estabelecimento: false, categoria: 'populated_place.neighbourhood' }],
  ];

  describe.each(VIAS)('%s', (_, via) => {
    it('C42: o estabelecimento tem o CEP pedido: serve ele, com a via no mesmo CEP, em outro ou sem CEP', () => {
      const certo = filial(0, CEP);
      for (const cep of [CEP, '1000-002', null])
        expect(nasDuasOrdens(certo, filial(1000, cep, via)), `via: ${cep}`).toEqual([certo, certo]);
    });

    it('C42: nenhum tem o CEP pedido: serve o estabelecimento', () => {
      for (const cep of ['1000-002', null]) {
        const certo = filial(0, cep);
        expect(nasDuasOrdens(certo, filial(1000, '1000-003', via)), `${cep}`).toEqual([certo, certo]);
      }
    });

    it('C42: só a via tem o CEP pedido: serve ela', () => {
      const certa = filial(1000, CEP, via);
      expect(nasDuasOrdens(filial(0, '1000-002'), certa)).toEqual([certa, certa]);
    });

    it('C42: só vias de nome igual, como antes: duas no CEP pedido ou nenhuma, null; uma só, serve', () => {
      const certa = filial(0, CEP, via);
      expect(nasDuasOrdens(certa, filial(1000, CEP, via))).toEqual([null, null]);
      expect(nasDuasOrdens(filial(0, '1000-002', via), filial(1000, '1000-003', via))).toEqual([null, null]);
      expect(nasDuasOrdens(certa, filial(1000, '1000-002', via))).toEqual([certa, certa]);
    });
  });

  it('C42: só o prédio tem o CEP pedido: serve ele, e não a filial de outro CEP', () => {
    const predio = filial(1000, CEP, { estabelecimento: false, categoria: 'building' });
    expect(nasDuasOrdens(filial(0, '1000-002'), predio)).toEqual([predio, predio]);
  });

  it('C42: dois estabelecimentos distantes continuam filiais (C40), com ou sem a parada na lista', () => {
    const parada = filial(5000, '1000-004', { categoria: 'public_transport.bus' });
    for (const [cepA, cepB] of [
      [CEP, CEP],
      ['1000-002', '1000-003'],
    ] as const) {
      const [a, b] = [filial(0, cepA), filial(1000, cepB)];
      expect(nasDuasOrdens(a, b), cepA).toEqual([null, null]);
      expect(escolherCandidato(NOME, CEP, [parada, a, b], true), `${cepA}, com a parada`).toBeNull();
    }
  });

  it('C42: duas filiais e a parada no CEP de uma delas: serve a filial do CEP pedido', () => {
    const [parada, outra, certa] = [
      filial(5000, CEP, { categoria: 'public_transport.bus' }),
      filial(0, '1000-002'),
      filial(1000, CEP),
    ];
    expect(escolherCandidato(NOME, CEP, [parada, outra, certa], true)).toEqual(certa);
    expect(escolherCandidato(NOME, CEP, [certa, outra, parada], true)).toEqual(certa);
  });
});

describe('C42 e C43 (P301): outro lugar do mesmo CEP não ganha do nome igual', () => {
  const [NOME, CEP] = ['Loja Exemplo', '1000-001'];
  const PARADA: Partial<Candidato> = { categoria: 'public_transport.bus' };
  const RUA: Partial<Candidato> = { estabelecimento: false, categoria: 'highway' };
  const PREDIO: Partial<Candidato> = { estabelecimento: false, categoria: 'building' };
  /** Um lugar de nome igual a tantos metros da origem. */
  const igual = (metros: number, cep: string | null, extra: Partial<Candidato> = {}) =>
    cand(NOME, { cep, lat: 1.5 + metros / 111_195, categoria: 'commercial', ...extra });
  const coisa = cand('Coisa', { cep: CEP, categoria: 'commercial' });
  const contido = cand('Loja', { cep: CEP, categoria: 'commercial', lat: 1.6 });
  const INTRUSOS = [[coisa], [contido], [coisa, contido]];

  const ordens = (lista: Candidato[]): Candidato[][] =>
    lista.length < 2 ? [lista] : lista.flatMap((c, i) => ordens(lista.toSpliced(i, 1)).map((resto) => [c, ...resto]));
  /** O mesmo resultado em todas as ordens da lista. */
  const conferir = (lista: Candidato[], esperado: Candidato | null, cep = CEP) => {
    for (const ordem of ordens(lista))
      expect(
        escolherCandidato(NOME, cep, ordem, true),
        ordem.map((c) => `${c.nomes[0]} ${c.categoria} ${c.cep}`).join(' | '),
      ).toEqual(esperado);
  };

  it.each(['1000-002', null, CEP])('C42: loja no CEP pedido e parada longe (CEP %s), com intrusos: a loja', (cep) => {
    const loja = igual(0, CEP);
    for (const via of [PARADA, RUA])
      for (const intrusos of INTRUSOS) conferir([loja, igual(1000, cep, via), ...intrusos], loja);
  });

  it('C42: loja e parada em outros CEPs, com intrusos: a loja', () => {
    const loja = igual(0, '1000-002');
    for (const via of [PARADA, RUA])
      for (const intrusos of INTRUSOS) conferir([loja, igual(1000, '1000-003', via), ...intrusos], loja);
  });

  it('C42: só a parada, a rua ou o prédio tem o CEP pedido, com intrusos: serve esse; dois assim, null', () => {
    const loja = igual(0, '1000-002');
    for (const extra of [PARADA, RUA, PREDIO]) {
      const certo = igual(1000, CEP, extra);
      for (const intrusos of INTRUSOS) conferir([loja, certo, ...intrusos], certo);
      conferir([loja, certo, igual(2000, CEP, extra), coisa], null);
    }
  });

  it.each([CEP, '1000-002', null])('C43: sem parada, a loja única (CEP %s) ganha dos intrusos', (cep) => {
    const loja = igual(0, cep);
    for (const intrusos of INTRUSOS) conferir([loja, ...intrusos], loja);
  });

  it('C43: a loja ganha da rua ou do prédio a até 150 m, mesmo com o CEP pedido só neles', () => {
    const loja = igual(0, '1000-002');
    for (const extra of [RUA, PREDIO]) conferir([loja, igual(100, CEP, extra), coisa], loja);
  });

  it('C43: só uma rua ou um prédio de nome igual, ou repetidos a até 150 m: "Coisa" no CEP pedido serve antes', () => {
    for (const extra of [RUA, PREDIO])
      for (const cep of [CEP, '1000-002']) {
        conferir([igual(0, cep, extra), coisa], coisa);
        conferir([igual(0, cep, extra), igual(100, cep, extra), coisa], coisa);
      }
    // Controle: sem "Coisa", a rua serve.
    conferir([igual(0, CEP, RUA)], igual(0, CEP, RUA));
  });

  it('C43: só ruas de nome igual a mais de 150 m, com "Coisa": a única do CEP pedido, ou null', () => {
    const certa = igual(0, CEP, RUA);
    conferir([certa, igual(1000, '1000-002', RUA), coisa], certa);
    conferir([certa, igual(1000, CEP, RUA), coisa], null);
    conferir([igual(0, '1000-002', RUA), igual(1000, '1000-003', RUA), coisa], null);
  });

  it('C43: sem candidato de nome igual, o nome contido com o CEP e o CEP sozinho servem', () => {
    const outroCep = cand('Teatro', { cep: '1000-002' });
    conferir([contido, outroCep], contido);
    conferir([coisa, outroCep], coisa);
  });

  it('C43: sem endereço recusado, nada muda: o intruso que vem antes serve', () => {
    for (const intruso of [coisa, contido])
      for (const cep of [CEP, '1000-002']) {
        const loja = igual(0, cep);
        for (const recusado of [undefined, false]) {
          expect(escolherCandidato(NOME, CEP, [intruso, loja], recusado)).toEqual(intruso);
          expect(escolherCandidato(NOME, CEP, [loja, intruso], recusado)).toEqual(loja);
        }
      }
  });

  it('C43: CEP de 4 dígitos: o nome contido não ganha da loja, e serve quando não há nome igual', () => {
    const contido4 = { ...contido, cep: '1000' };
    const coisa4 = { ...coisa, cep: '1000' };
    for (const cep of ['1000', '1001']) conferir([igual(0, cep), contido4, coisa4], igual(0, cep), '1000');
    conferir([contido4, coisa4], contido4, '1000');
    // "Coisa" não serve só pelo CEP (C41): sobra a rua de nome igual.
    conferir([igual(0, '1000', RUA), coisa4], igual(0, '1000', RUA), '1000');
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

  it.each([
    ['museu', { tourism: 'museum', amenity: 'cafe', shop: 'gift', historic: 'building' }],
    ['hotel', { tourism: 'hotel', amenity: 'restaurant' }],
    ['hotel', { tourism: 'hotel', shop: 'bakery', historic: 'building' }],
    ['restaurante', { amenity: 'restaurant', historic: 'building' }],
    ['restaurante', { amenity: 'restaurant', shop: 'pastry' }],
    ['restaurante', { amenity: 'pub', tourism: 'attraction' }],
    ['cafe', { amenity: 'cafe', shop: 'deli' }],
    ['cafe', { shop: 'pastry', tourism: 'attraction' }],
    ['loja', { shop: 'department_store', tourism: 'attraction' }],
    ['loja', { amenity: 'marketplace', leisure: 'garden' }],
    ['parque', { leisure: 'park', tourism: 'attraction', historic: 'yes' }],
  ] as [string, Record<string, string>][])('C28 (P273): marcas de dois tipos: %s em %j', (tipo, marcas) => {
    expect(tipoDoLugar(marcas)).toBe(tipo);
    // A ordem em que as marcas chegam não importa.
    expect(tipoDoLugar(Object.fromEntries(Object.entries(marcas).reverse()))).toBe(tipo);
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

  // P281: o rastro grava o endereço completo de cada `fetch`, com a chave da Geoapify.
  type Observabilidade = { traces?: { enabled?: boolean } };
  type Config = { observability?: Observabilidade; env: Record<string, { observability?: Observabilidade }> };
  /** JSONC em objeto: tira comentário e vírgula final, sem tocar no que está entre aspas ("https://", "/api/*"). */
  const lerConfig = () =>
    JSON.parse(
      ler('wrangler.jsonc')
        .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '$1')
        .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, '$1'),
    ) as Config;
  /** Os ambientes sem rastro desligado às claras. A seção própria de um ambiente substitui a da raiz inteira. */
  const comRastro = (c: Config) =>
    [
      ['producao', c.observability] as const,
      ...Object.entries(c.env).map(([n, e]) => [n, e.observability ?? c.observability] as const),
    ]
      .filter(([, o]) => o?.traces?.enabled !== false)
      .map(([nome]) => nome);

  it('C32 (P281): os rastros estão desligados na produção e no ambiente de teste', () => {
    expect(Object.keys(lerConfig().env)).toContain('teste');
    expect(comRastro(lerConfig())).toEqual([]);
  });

  it('C32 (P281): a verificação acusa a linha que sai, a que liga e a seção própria do teste sem ela', () => {
    const mudar = (f: (c: Config) => void) => {
      const c = lerConfig();
      f(c);
      return comRastro(c);
    };
    expect(mudar((c) => delete c.observability!.traces)).toEqual(['producao', 'teste']);
    expect(mudar((c) => (c.observability!.traces = { enabled: true }))).toEqual(['producao', 'teste']);
    expect(mudar((c) => delete c.observability)).toEqual(['producao', 'teste']);
    expect(mudar((c) => (c.env.teste!.observability = {}))).toEqual(['teste']);
    expect(mudar((c) => (c.env.teste!.observability = { traces: { enabled: false } }))).toEqual([]);
  });
});
