import { describe, expect, it } from 'vitest';
import { estimar, kmNaTela, linkEntre, minutosNaTela } from '../../src/shared/trecho';

// F12, PR 3a (funções puras): a distância e o tempo a pé entre dois pontos (C11), o link da rota (C12 e C13) e os pares do
// dia (C12, C15). Tela: tests/e2e/f12-trechos*.spec.ts; ponto aproximado: f10-ponto-osm.test.ts. Tudo inventado.

type Ponto = { lat: number; lng: number };
type Parada = Parameters<typeof linkEntre>[0];

/** Um ponto a tantos km ao norte e a leste de outro, em linha reta (esfera de 6.371 km). */
const GRAU = (Math.PI * 6371) / 180;
const a = (de: Ponto, norte: number, leste = 0): Ponto => ({
  lat: de.lat + norte / GRAU,
  lng: de.lng + leste / (GRAU * Math.cos((de.lat * Math.PI) / 180)),
});
const ORIGEM = { lat: 12.3, lng: -45.6 };
const SETENTRIONAL = { lat: 60, lng: 10 };

describe('C11: estimar', () => {
  it.each([
    [0.5, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -2],
    [1.5, 1.5],
  ])('C11: a pé, linha reta × 1,2 a 4,5 km/h: %d km ao norte e %d a leste', (norte, leste) => {
    const km = Math.hypot(norte, leste) * 1.2;
    for (const de of [ORIGEM, SETENTRIONAL]) {
      const e = estimar(de, a(de, norte, leste))!;
      expect(e.modo).toBe('pe');
      if (e.modo !== 'pe') return;
      expect(Math.abs(e.km / km - 1)).toBeLessThan(0.005);
      expect(e.min).toBeCloseTo((e.km / 4.5) * 60, 6);
    }
  });

  it('C11: acima de 3 km, já com o × 1,2: só a distância, com o tempo a pé à parte', () => {
    const e = estimar(ORIGEM, a(ORIGEM, 5))!;
    expect(e).toEqual({ modo: 'longo', km: expect.any(Number) as number, minPe: expect.any(Number) as number });
    expect(Math.abs(e.km / 6 - 1)).toBeLessThan(0.005);
    if (e.modo === 'longo') expect(e.minPe).toBeCloseTo((e.km / 4.5) * 60, 6);
  });

  it.each([
    ['100 m', 0.1, null, 'pe'],
    ['3 km', 3, 'pe', 'longo'],
    ['100 km', 100, 'longo', null],
  ] as const)('C11: o limite de %s conta com o × 1,2', (_, limite, antes, depois) => {
    const modo = (km: number) => estimar(ORIGEM, a(ORIGEM, km / 1.2))?.modo ?? null;
    expect(modo(limite * 0.99)).toBe(antes);
    expect(modo(limite * 1.01)).toBe(depois);
    // Sem o × 1,2, a virada seria aqui.
    expect(modo(limite * 1.19)).toBe(depois);
  });

  it('C11: o mesmo ponto: null; ida e volta dão o mesmo', () => {
    expect(estimar(ORIGEM, ORIGEM)).toBeNull();
    const b = a(ORIGEM, 1, 1);
    expect(estimar(b, ORIGEM)!.km).toBeCloseTo(estimar(ORIGEM, b)!.km, 9);
  });

  it('Borda: dos dois lados da linha de 180 graus, a distância é a curta', () => {
    const e = estimar({ lat: -17, lng: 179.995 }, { lat: -17, lng: -179.995 })!;
    expect(e.modo).toBe('pe');
    expect(e.km).toBeGreaterThan(1.2);
    expect(e.km).toBeLessThan(1.4);
  });
});

describe('C11: o arredondamento da tela', () => {
  it.each([
    [0.2, 1],
    [1.4, 1],
    [1.6, 2],
    [9.4, 9],
    [10, 10],
    [12, 10],
    [13, 15],
    [17, 15],
    [18, 20],
    [40, 40],
  ])('C11: %d min → %d: de 1 em 1 até 10, no mínimo 1; depois, de 5 em 5', (min, esperado) => {
    expect(Number(minutosNaTela(min))).toBe(esperado);
  });

  it.each([
    [3.04, '3'],
    [3.14, '3,1'],
    [6, '6'],
    [9.94, '9,9'],
    [9.97, '10'],
    [10.4, '10'],
    [10.6, '11'],
    [99.7, '100'],
  ])('C11: %d km → "%s": uma casa até 10 km; depois, inteira; inteiro sem casa', (km, esperado) => {
    expect(String(kmNaTela(km))).toBe(esperado);
  });
});

describe('C12 e C13: linkEntre', () => {
  const lugar = (ponto: Ponto | null, texto: string | null): Parada => ({ ponto, texto, transporte: false });
  const transporte = (texto: string | null, ponto: Ponto | null = null): Parada => ({ ponto, texto, transporte: true });
  const partes = (link: string | null) => {
    if (link === null) return null;
    const u = new URL(link);
    expect(u.origin + u.pathname).toBe('https://www.google.com/maps/dir/');
    expect([...u.searchParams.keys()].sort()).toEqual(['api', 'destination', 'origin', 'travelmode']);
    expect(u.searchParams.get('api')).toBe('1');
    return ['origin', 'destination', 'travelmode'].map((k) => u.searchParams.get(k));
  };
  const TEXTO = 'Café Exemplo & Pão, Rua Exemplo 12, 1234 Cidade';
  const COM_PONTO = lugar({ lat: 1.5, lng: -2.5 }, 'Nome que não vai');

  it('C13: o ponto exato na frente do texto; sem ponto, nome e endereço; origem e destino na ordem', () => {
    expect(partes(linkEntre(COM_PONTO, lugar(null, TEXTO), 'walking'))).toEqual(['1.5,-2.5', TEXTO, 'walking']);
    expect(partes(linkEntre(lugar(null, TEXTO), COM_PONTO, 'transit'))).toEqual([TEXTO, '1.5,-2.5', 'transit']);
  });

  it('C12: transporte: vale a estação, nos dois lados, mesmo que venha um ponto', () => {
    const estacao = transporte('Estação Exemplo', { lat: 9.5, lng: 9.5 });
    expect(partes(linkEntre(estacao, COM_PONTO, 'transit'))).toEqual(['Estação Exemplo', '1.5,-2.5', 'transit']);
    expect(partes(linkEntre(COM_PONTO, estacao, 'transit'))).toEqual(['1.5,-2.5', 'Estação Exemplo', 'transit']);
  });

  it('C12: falta um lado, ou o texto está vazio: null', () => {
    for (const falta of [lugar(null, null), lugar(null, ''), transporte(null), transporte('')]) {
      expect(linkEntre(falta, COM_PONTO, 'walking')).toBeNull();
      expect(linkEntre(COM_PONTO, falta, 'transit')).toBeNull();
    }
  });

  it('Borda: até 2.048 caracteres, contados no link pronto; mais um: null', () => {
    const com = (n: number, letra = 'a') => linkEntre(COM_PONTO, lugar(null, letra.repeat(n)), 'transit');
    const fixo = com(1)!.length - 1;
    expect(com(2048 - fixo)).toHaveLength(2048);
    expect(com(2049 - fixo)).toBeNull();
    // Uma letra com acento ocupa seis no link.
    expect(com(400, 'é')).toBeNull();
  });
});

describe('C12 e C15: trechosDoDia', () => {
  interface Item {
    tipo: 'reserva' | 'lugar';
    reserva?: { id: string };
    lugar?: { id: string };
  }
  // Caminho numa variável: ver f12-ordem.test.ts.
  const CAMINHO = new URL('../../src/client/roteiro.ts', import.meta.url).href;
  const reserva = (id: string, tipo = 'evento') => ({
    id,
    tipo,
    titulo: id,
    inicio: { local: '2027-02-08T10:00', fuso: 'Europe/London' },
    fim: null,
  });
  const R = (id: string, tipo?: string): Item => ({ tipo: 'reserva', reserva: reserva(id, tipo) });
  const L = (id: string): Item => ({ tipo: 'lugar', lugar: { id } });
  const pares = async (itens: Item[], hospedagens: { id: string }[] = []) => {
    const { trechosDoDia } = (await import(CAMINHO)) as {
      trechosDoDia(itens: Item[], hospedagens: { id: string }[]): { de: Item; para: Item }[];
    };
    const id = (i: Item) => (i.tipo === 'reserva' ? i.reserva! : i.lugar!).id;
    return trechosDoDia(itens, hospedagens).map((t) => `${id(t.de)}>${id(t.para)}`);
  };
  const H1 = reserva('h1', 'hospedagem');
  const H2 = reserva('h2', 'hospedagem');

  it('C12: cada item e o seguinte, na ordem; o trem no meio nunca é pulado', async () => {
    expect(await pares([L('a'), R('T', 'trem'), L('b'), R('J')])).toEqual(['a>T', 'T>b', 'b>J']);
  });

  it('C15: uma hospedagem: o primeiro trecho sai dela; duas ou nenhuma: não há esse trecho', async () => {
    const itens = [L('a'), L('b')];
    expect(await pares(itens, [H1])).toEqual(['h1>a', 'a>b']);
    expect(await pares(itens, [H1, H2])).toEqual(['a>b']);
    expect(await pares(itens)).toEqual(['a>b']);
  });

  it('Bordas: um item só, com e sem hospedagem; dia vazio, mesmo com hospedagem', async () => {
    expect(await pares([L('a')])).toEqual([]);
    expect(await pares([L('a')], [H1])).toEqual(['h1>a']);
    expect(await pares([], [H1])).toEqual([]);
    expect(await pares([])).toEqual([]);
  });
});
