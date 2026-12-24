import { describe, expect, it } from 'vitest';
import {
  chaveDoTrecho,
  dataDeReferencia,
  escolherViagem,
  estimar,
  kmNaTela,
  linkEntre,
  minutosNaTela,
} from '../../src/shared/trecho';

// F12, PR 3a (funções puras): a distância e o tempo a pé entre dois pontos (C11), o link da rota (C12 e C13) e os pares do
// dia (C12, C15). PR 3b: a chave, a data e a escolha do tempo de transporte (C20, C24), o que a tela pede e quando para
// (C20b) e o texto da linha com ele. Tela: tests/e2e/f12-trechos*.spec.ts; ponto aproximado: f10-ponto-osm.test.ts. Tudo inventado.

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

// ---------- PR 3b ----------

describe('C19 e C23: chaveDoTrecho', () => {
  const [p, q] = [
    { lat: 12.3, lng: -45.6 },
    { lat: 12.36, lng: -45.65 },
  ];
  it('Borda: a ida e a volta são trechos diferentes', () => {
    expect(chaveDoTrecho(p, q)).not.toBe(chaveDoTrecho(q, p));
  });

  it('C23: 4 casas: a quinta não muda a chave; a quarta muda, em cada uma das quatro coordenadas', () => {
    const chave = chaveDoTrecho(p, q);
    const com = (d: number) => [
      chaveDoTrecho({ ...p, lat: p.lat + d }, q),
      chaveDoTrecho({ ...p, lng: p.lng + d }, q),
      chaveDoTrecho(p, { ...q, lat: q.lat + d }),
      chaveDoTrecho(p, { ...q, lng: q.lng + d }),
    ];
    expect(com(0.00002)).toEqual([chave, chave, chave, chave]);
    expect(new Set([chave, ...com(0.0001)]).size).toBe(5);
  });
});

describe('C24: dataDeReferencia', () => {
  const DIA_MS = 86_400_000;
  const somar = (dia: string, n: number) => new Date(Date.parse(dia) + n * DIA_MS).toISOString().slice(0, 10);
  const parado = (dia: string) => dia.slice(5) >= '12-20' || dia.slice(5) <= '01-06';
  /** A regra da spec, feita de outro jeito: anda dia a dia até a primeira terça que serve. */
  const terca = (hoje: string) => {
    let d = somar(hoje, 7);
    while (new Date(d).getUTCDay() !== 2 || parado(d)) d = somar(d, 1);
    return d;
  };
  /** Dia e hora no lugar, pela hora aproximada da longitude. */
  const noLugar = (instante: string, lng: number) =>
    new Date(Date.parse(instante) + Math.round(lng / 15) * 3_600_000).toISOString().slice(0, 16);

  it('C24: todo dia de 3 anos, em 7 longitudes: a primeira terça a 7 dias ou mais, fora de 20/12 a 06/01, às 10h do lugar', () => {
    const erros: string[] = [];
    for (let d = '2026-06-01'; d < '2029-06-01'; d = somar(d, 1))
      for (const lng of [-180, -119, -45.6, 0, 13, 139, 180]) {
        const visto = noLugar(dataDeReferencia(d, lng), lng);
        if (visto !== `${terca(d)}T10:00`) erros.push(`${d}, ${lng}: ${visto}`);
      }
    expect(erros).toEqual([]);
  });

  it.each([
    ['numa terça, a seguinte serve (7 dias)', '2027-02-02', 0, '2027-02-09T10:00'],
    ['numa quarta, a de dali a 13 dias', '2027-02-03', 0, '2027-02-16T10:00'],
    ['19/12 ainda serve quando é terça', '2028-12-12', 0, '2028-12-19T10:00'],
    ['de 20/12 a 06/01, pula para a primeira terça depois', '2026-12-10', 0, '2027-01-12T10:00'],
    ['07/01 já serve', '2024-12-25', 0, '2025-01-07T10:00'],
    ['no extremo leste, o instante cai na segunda', '2026-12-24', 180, '2027-01-11T22:00'],
    ['no extremo oeste, na própria terça', '2026-12-24', -180, '2027-01-12T22:00'],
  ])('C24: %s', (_, hoje, lng, esperado) => {
    const visto = dataDeReferencia(hoje, lng);
    expect(visto).toMatch(/Z$/);
    expect(new Date(visto).toISOString().slice(0, 16)).toBe(esperado);
  });
});

describe('C20: escolherViagem', () => {
  const PEDIDA = '2027-01-12T10:00:00Z';
  const hora = (min: number) => new Date(Date.parse(PEDIDA) + min * 60_000).toISOString().replace('.000', '');
  /** Uma opção que sai e chega tantos minutos depois da hora pedida. */
  const opcao = (sai: number, chega: number) => ({
    startTime: hora(sai),
    endTime: hora(chega),
    duration: (chega - sai) * 60,
  });
  const escolher = (...itineraries: unknown[]) => escolherViagem({ itineraries }, PEDIDA);

  it('C19: a duração em minutos, sem a espera inicial', () => {
    expect(escolher(opcao(1, 36))).toBe(35);
    expect(escolher(opcao(40, 75))).toBe(35);
  });

  it('C20: partida 60 min depois serve; 61, não', () => {
    expect(escolher(opcao(60, 95))).toBe(35);
    expect(escolher(opcao(61, 96))).toBeNull();
  });

  it('Interface: a que chega primeiro, em qualquer posição, mesmo que demore mais', () => {
    const [longa, curta] = [opcao(0, 50), opcao(35, 55)];
    expect(escolher(longa, curta)).toBe(50);
    expect(escolher(curta, longa)).toBe(50);
  });

  it('Interface: primeiro se escolhe, e só então se conferem os 60 min', () => {
    expect(escolher(opcao(5, 200), opcao(61, 90))).toBeNull();
  });

  it('C20: vazia ou ilegível: null, sem lançar', () => {
    expect(escolher()).toBeNull();
    for (const r of [null, undefined, 'texto', 7, [], {}, { itineraries: null }, { itineraries: 'x' }])
      expect(escolherViagem(r, PEDIDA), JSON.stringify(r)).toBeNull();
    for (const i of [null, 'x', {}, { startTime: 'x', endTime: 'y', duration: 60 }])
      expect(escolher(i), JSON.stringify(i)).toBeNull();
  });
});

describe('C19 a C23: o que a tela mostra e pede', () => {
  interface Falta {
    chave: string;
    de: string;
    para: string;
  }
  interface Linha {
    n: number;
    texto: string;
    link: string | null;
    falta: Falta | null;
  }
  type Resposta = { chave: string; minutos: number | null } | { estado: 'aguarde'; motivo: string };
  type Item = { tipo: 'lugar'; lugar: { id: string } } | { tipo: 'reserva'; reserva: { id: string } };
  // Caminho numa variável: ver f12-ordem.test.ts.
  const CAMINHO = new URL('../../src/client/trechos.ts', import.meta.url).href;
  const cliente = async () =>
    (await import(CAMINHO)) as {
      trechosNaTela(itens: Item[], hospedagens: unknown[], tempos?: Record<string, number | null>): Linha[];
      trechosAPedir(dias: { dia: string; trechos: Linha[] }[], hoje: string): Falta[];
      falhasDepoisDe(resposta: Resposta | null, falhas: number): number | null;
    };

  const HOJE = '2027-06-15';
  const norte = (lat: number) => ({ lat, lng: -45.6 });
  const lugar = (id: string, lat: number): Item => ({
    tipo: 'lugar',
    lugar: { id, nome: id, mapsLink: '', ponto: norte(lat), lugarMaps: null, pontoAproximado: null, dias: [] } as {
      id: string;
    },
  });
  const reserva = (id: string, lat: number, inicio: string, fim: string | null = null, tipo = 'evento') => {
    const ponta = (local: string) => ({ local, fuso: 'America/Sao_Paulo' });
    return {
      id,
      tipo,
      titulo: id,
      inicio: ponta(inicio),
      fim: fim && ponta(fim),
      origem: null,
      destino: null,
      mapsLink: null,
      ponto: norte(lat),
      lugarMaps: null,
      pontoAproximado: null,
    };
  };
  const R = (...a: Parameters<typeof reserva>): Item => ({ tipo: 'reserva', reserva: reserva(...a) });
  const chave = (de: number, para: number) => chaveDoTrecho(norte(de), norte(para));
  const modo = (l: Linha) => new URL(l.link!).searchParams.get('travelmode');

  // 0,03 grau: 4 km, 53 min a pé, "55" na tela. 0,06 grau: 8 km.
  const [A, B, C] = [lugar('a', 12.3), lugar('b', 12.33), lugar('c', 12.39)];

  it('C19: sem tempo, a distância, e o trecho falta; com ele, os minutos arredondados, e não falta mais', async () => {
    const { trechosNaTela } = await cliente();
    const [antes] = trechosNaTela([A, C], [], {});
    expect(antes).toMatchObject({ texto: 'cerca de 12 km', falta: { chave: chave(12.3, 12.39), de: 'a', para: 'c' } });
    expect(modo(antes!)).toBe('transit');
    const [depois] = trechosNaTela([A, C], [], { [chave(12.3, 12.39)]: 33 });
    expect(depois).toMatchObject({ texto: 'cerca de 35 min de transporte', falta: null });
    expect(modo(depois!)).toBe('transit');
  });

  it('C20: transporte igual a andar, ou mais lento, já arredondados: o tempo a pé, com o link a pé; mais rápido: o transporte', async () => {
    const { trechosNaTela } = await cliente();
    const ver = (min: number) => {
      const [l] = trechosNaTela([A, B], [], { [chave(12.3, 12.33)]: min });
      return [l!.texto, modo(l!), l!.falta];
    };
    expect(ver(52)).toEqual(['cerca de 50 min de transporte', 'transit', null]);
    // 53 vira 55, como os 53 a pé.
    for (const min of [53, 55, 90]) expect(ver(min), String(min)).toEqual(['cerca de 55 min a pé', 'walking', null]);
  });

  it('C20: sem rota gravado: a distância, e não se pede de novo', async () => {
    const { trechosNaTela } = await cliente();
    const [l] = trechosNaTela([A, C], [], { [chave(12.3, 12.39)]: null });
    expect(l).toMatchObject({ texto: 'cerca de 12 km', falta: null });
    expect(modo(l!)).toBe('transit');
  });

  it('C23 e Borda: o tempo só vale para a chave dele: nem para a volta, nem para o ponto mudado', async () => {
    const { trechosNaTela } = await cliente();
    const tempos = { [chave(12.3, 12.39)]: 30 };
    for (const itens of [
      [C, A],
      [A, lugar('c', 12.391)],
    ]) {
      const [l] = trechosNaTela(itens, [], tempos);
      expect(l!.texto).toBe('cerca de 12 km');
      expect(l!.falta).not.toBeNull();
    }
  });

  it('C19: só falta o trecho acima de 3 km, até 100 km e com os dois pontos; o que sai da hospedagem também', async () => {
    const { trechosNaTela } = await cliente();
    const falta = (itens: Item[], h: unknown[] = []) =>
      trechosNaTela(itens, h, {}).map((l) => l.falta && `${l.falta.de}>${l.falta.para}`);
    expect(falta([A, lugar('perto', 12.31)])).toEqual([null]);
    expect(falta([A, lugar('longe', 14.5)])).toEqual([null]);
    const semPonto = lugar('s', 12.5);
    if (semPonto.tipo === 'lugar') Object.assign(semPonto.lugar, { ponto: null, lugarMaps: 'Café, Rua Exemplo 1' });
    expect(falta([A, semPonto])).toEqual([null]);
    expect(falta([A], [reserva('hotel', 12.5, '2027-06-12T15:00', '2027-06-18T11:00', 'hospedagem')])).toEqual([
      'hotel>a',
    ]);
  });

  it.each([
    ['21:59', true],
    ['22:00', false],
    ['23:00', false],
    ['00:00', false],
    ['04:59', false],
    ['05:00', true],
  ])('C20: saída às %s: pede? %s; de noite, só a distância, mesmo com o tempo gravado', async (h, pede) => {
    const { trechosNaTela } = await cliente();
    const tempos = { [chave(12.3, 12.39)]: 30 };
    for (const [rotulo, de] of [
      ['fim', R('r', 12.3, '2027-06-14T12:00', `${HOJE}T${h}`)],
      ['sem fim, o começo', R('r', 12.3, `${HOJE}T${h}`)],
    ] as const) {
      expect(trechosNaTela([de, C], [], {})[0]!.falta !== null, rotulo).toBe(pede);
      expect(trechosNaTela([de, C], [], tempos)[0]!.texto, rotulo).toBe(
        pede ? 'cerca de 30 min de transporte' : 'cerca de 12 km',
      );
    }
  });

  it('C20: começo de noite com fim de dia pede; reserva de dia todo não conta como noite; chegar de noite também não', async () => {
    const { trechosNaTela } = await cliente();
    const pede = (de: Item, para: Item) => trechosNaTela([de, para], [], {})[0]!.falta !== null;
    expect(pede(R('r', 12.3, '2027-06-14T23:00', `${HOJE}T09:00`), C)).toBe(true);
    expect(pede(R('r', 12.3, HOJE), C)).toBe(true);
    expect(pede(A, R('r', 12.39, `${HOJE}T23:00`))).toBe(true);
  });

  it('Interface e Bordas: de hoje em diante e depois os passados, na ordem do dia; ida e volta são dois', async () => {
    const { trechosNaTela, trechosAPedir } = await cliente();
    const dia = (d: number, ...itens: Item[]) => ({
      dia: `2027-06-${d}`,
      trechos: trechosNaTela(itens, [], { [chave(12.6, 12.7)]: 30 }),
    });
    const [E, F, G] = [lugar('e', 12.5), lugar('f', 12.6), lugar('g', 12.7)];
    // A lista pode repetir o par de dois dias: quem garante um pedido só é a tela (tests/e2e/f12-tempos.spec.ts).
    const pedir = (dias: ReturnType<typeof dia>[]) => [
      ...new Set(trechosAPedir(dias, HOJE).map((f) => `${f.de}>${f.para}`)),
    ];
    expect(
      pedir([
        dia(13, E, A),
        dia(14, A, C),
        // De f a g já tem tempo.
        dia(15, A, B, C, F, G),
        dia(16, C, B, A),
        dia(17, A, B, E),
      ]),
    ).toEqual(['a>b', 'b>c', 'c>f', 'c>b', 'b>a', 'b>e', 'e>a', 'a>c']);
    expect(pedir([])).toEqual([]);
  });

  // P358: hospedagem nunca conta como saída à noite, no topo do dia ou na lista.
  // "Hoje" é 15/06: a estada até 18/06 está no meio; a que termina em 15/06, no dia da saída.
  it.each([
    ['dia do meio, saída às 04:00', '2027-06-18T04:00'],
    ['dia do meio, saída às 23:00', '2027-06-18T23:00'],
    ['dia da saída, às 04:00', `${HOJE}T04:00`],
    ['dia da saída, às 23:00', `${HOJE}T23:00`],
  ])(
    'C20 (P358): hospedagem no topo, %s: o trecho dela é pedido e mostra o tempo; o da reserva que termina às 23h, não',
    async (_, saida) => {
      const { trechosNaTela, trechosAPedir } = await cliente();
      const hotel = reserva('hotel', 12.3, '2027-06-12T15:00', saida, 'hospedagem');
      const itens = [R('show', 12.39, `${HOJE}T20:00`, `${HOJE}T23:00`), lugar('fim', 12.48)];
      const pedidos = trechosAPedir([{ dia: HOJE, trechos: trechosNaTela(itens, [hotel], {}) }], HOJE);
      expect(pedidos).toEqual([{ chave: chave(12.3, 12.39), de: 'hotel', para: 'show' }]);
      const tempos = { [chave(12.3, 12.39)]: 30, [chave(12.39, 12.48)]: 30 };
      expect(trechosNaTela(itens, [hotel], tempos).map((l) => l.texto)).toEqual([
        'cerca de 30 min de transporte',
        'cerca de 12 km',
      ]);
    },
  );

  it.each([
    ['às 15:00, saída às 04:00 dias depois', '15:00', '2027-06-18T04:00'],
    ['às 23:00, saída às 11:00 dias depois', '23:00', '2027-06-18T11:00'],
    ['às 23:00, sem fim', '23:00', null],
  ])(
    'C20 (P358): hospedagem na lista, no dia da entrada, %s: o trecho dela é pedido e mostra o tempo; o da reserva que termina às 23h, não',
    async (_, entrada, saida) => {
      const { trechosNaTela, trechosAPedir } = await cliente();
      const hotel = (lat: number) => R('hotel', lat, `${HOJE}T${entrada}`, saida, 'hospedagem');
      const show = (lat: number) => R('show', lat, `${HOJE}T20:00`, `${HOJE}T23:00`);
      const [meio, fim] = [lugar('meio', 12.39), lugar('fim', 12.57)];
      // Na ordem do dia: o show começa às 20:00.
      const itens = entrada < '20:00' ? [hotel(12.3), meio, show(12.48), fim] : [show(12.3), meio, hotel(12.48), fim];
      const pedidos = trechosAPedir([{ dia: HOJE, trechos: trechosNaTela(itens, [], {}) }], HOJE);
      expect(pedidos.map((f) => `${f.de}>${f.para}`)).toEqual(
        entrada < '20:00' ? ['hotel>meio', 'meio>show'] : ['meio>hotel', 'hotel>fim'],
      );
      const pares = [chave(12.3, 12.39), chave(12.39, 12.48), chave(12.48, 12.57)];
      const [tempo, km] = ['cerca de 30 min de transporte', 'cerca de 12 km'];
      expect(trechosNaTela(itens, [], Object.fromEntries(pares.map((k) => [k, 30]))).map((l) => l.texto)).toEqual(
        entrada < '20:00' ? [tempo, tempo, km] : [km, tempo, tempo],
      );
    },
  );

  it('C15 e C20 (P358): duas hospedagens em curso: nenhum trecho sai do topo, e a reserva que termina às 23h, primeira da lista, conta como noite', async () => {
    const { trechosNaTela, trechosAPedir } = await cliente();
    const hotel = (id: string, lat: number) => reserva(id, lat, '2027-06-12T15:00', '2027-06-18T04:00', 'hospedagem');
    const itens = [R('show', 12.39, `${HOJE}T20:00`, `${HOJE}T23:00`), lugar('fim', 12.48)];
    const ver = (tempos: Record<string, number>) =>
      trechosNaTela(itens, [hotel('h1', 12.3), hotel('h2', 12.2)], tempos);
    expect(ver({ [chave(12.39, 12.48)]: 30 }).map((l) => l.texto)).toEqual(['cerca de 12 km']);
    expect(trechosAPedir([{ dia: HOJE, trechos: ver({}) }], HOJE)).toEqual([]);
  });

  it('Borda: o mesmo par, de noite num dia e de dia no outro: pedido uma vez, pelo dia', async () => {
    const { trechosNaTela, trechosAPedir } = await cliente();
    const dias = [
      { dia: HOJE, trechos: trechosNaTela([R('noite', 12.3, `${HOJE}T23:00`), C], [], {}) },
      { dia: '2027-06-16', trechos: trechosNaTela([A, C], [], {}) },
    ];
    expect(trechosAPedir(dias, HOJE).map((f) => f.de)).toEqual(['a']);
  });

  it('C20b: falhasDepoisDe: 200 zera; "trecho" não conta nem zera; a segunda "falhou" seguida, "servico" e erro param', async () => {
    const { falhasDepoisDe } = await cliente();
    const aguarde = (motivo: string) => ({ estado: 'aguarde' as const, motivo });
    for (const falhas of [0, 1]) {
      for (const minutos of [12, null]) expect(falhasDepoisDe({ chave: 'k', minutos }, falhas)).toBe(0);
      expect(falhasDepoisDe(aguarde('trecho'), falhas)).toBe(falhas);
      expect(falhasDepoisDe(aguarde('servico'), falhas)).toBeNull();
      expect(falhasDepoisDe(null, falhas)).toBeNull();
    }
    expect(falhasDepoisDe(aguarde('falhou'), 0)).toBe(1);
    expect(falhasDepoisDe(aguarde('falhou'), 1)).toBeNull();
  });
});
