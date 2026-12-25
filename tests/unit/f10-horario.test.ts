import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buscarPontos } from '../../src/worker/pontos';
import { cenario, criarReserva, exigir, linkDoLugar, tirar, V, viaApp, type Cenario, type Env } from './f03-apoio';

// F10, PR 4 (C50 a C53 e o limite do C54): o horário na busca dos pontos e na API de lugares. Leitura do texto:
// tests/scripts/f10-horario.test.ts; tela: tests/e2e/f10-horario*.spec.ts. As outras etapas da fila: f10-pontos.test.ts.
// A Geoapify falsa é um espião no fetch: nenhum pedido sai (C32, C59). O relógio é injetado em `buscarPontos`. Lugares,
// referências e coordenadas inventados.

vi.setConfig({ testTimeout: 60_000 });

const CHAVE = 'chave-falsa-geoapify-vitest';
const FALSO = 'http://geoapify.falso.test';
const COM_CHAVE = { ...env, GEOAPIFY_KEY: CHAVE } as unknown as Env;
const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

// ---------- Relógio ----------
/** Meio-dia (UTC) do segundo dia da viagem do cenário, que vai de 10 a 20/01/2027. */
const INICIO = Date.UTC(2027, 0, 11, 12);
let agora = INICIO;
const passar = (ms: number) => void (agora += ms);
const RELOGIO = {
  agora: () => agora,
  esperar: (ms: number) => {
    passar(ms);
    return Promise.resolve();
  },
  sql: () => String(agora),
};
beforeEach(async () => {
  agora = INICIO;
  await liberar();
});
afterEach(() => void vi.restoreAllMocks());

// ---------- Geoapify falsa ----------
type Qual = 'busca' | 'raio' | 'ficha' | 'vizinhos' | 'horario';
interface Pedido {
  /** `ficha`: a da etapa do tipo, pelo `id`; `horario`: a etapa nova, pela referência (`osm_id` e `osm_type`). */
  qual: Qual;
  q: Record<string, string>;
  abertos: number;
}
function qualDe({ pathname, searchParams }: URL): Qual {
  if (pathname === '/v2/places') return 'vizinhos';
  if (pathname === '/v2/place-details') return searchParams.has('osm_id') ? 'horario' : 'ficha';
  if (pathname !== '/v1/geocode/search') throw new Error(`caminho desconhecido: ${pathname}`);
  return searchParams.has('filter') ? 'raio' : 'busca';
}
type Responder = (p: Pedido) => unknown;
function geoapify(outras: Partial<Record<Qual, Responder>> = {}): Pedido[] {
  const pedidos: Pedido[] = [];
  let abertos = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada) => {
    const url = new URL(entrada instanceof Request ? entrada.url : String(entrada));
    if (url.origin !== FALSO) throw new Error(`pedido para fora: ${url.origin}`);
    const p: Pedido = { qual: qualDe(url), q: Object.fromEntries(url.searchParams), abertos: abertos++ };
    pedidos.push(p);
    try {
      const r = await (outras[p.qual] ?? PADRAO[p.qual])(p);
      return r instanceof Response ? r : Response.json(r);
    } finally {
      abertos--;
    }
  });
  return pedidos;
}
const PONTO = { lat: 38.71234, lng: -9.13456 };
const NOME = 'Museu Inventado';
const TERCA = 'Tu-Su 10:00-17:00';
const QUARTA = 'We-Mo 09:30-18:30; Dec 25 off; PH off';
/** Uma ficha; o horário vem na marca crua e, como no serviço, também fora dela. */
const ficha = (raw: Record<string, unknown>) => ({
  features: [
    {
      properties: {
        ...(raw.opening_hours ? { opening_hours: raw.opening_hours } : {}),
        datasource: { raw: { osm_id: 700, osm_type: 'r', name: NOME, tourism: 'museum', ...raw } },
      },
    },
  ],
});
const achado = (p: Pedido) => {
  const name = p.q.text!.split(',')[0]!;
  const comum = { result_type: 'amenity', category: 'tourism', postcode: '1000-001', lat: PONTO.lat, lon: PONTO.lng };
  return { results: [{ name, other_names: {}, place_id: `id-de-${name}`, ...comum }] };
};
/** A ficha que a etapa nova pediu, com esta marca. */
const daPedida =
  (opening_hours?: string): Responder =>
  (p) =>
    ficha({ osm_id: Number(p.q.osm_id), osm_type: p.q.osm_type, ...(opening_hours ? { opening_hours } : {}) });
const PADRAO: Record<Qual, Responder> = {
  busca: achado,
  raio: achado,
  ficha: (p) => ficha({ name: p.q.id!.replace('id-de-', ''), opening_hours: TERCA }),
  vizinhos: () => ({ features: [] }),
  horario: daPedida(TERCA),
};
const quais = (pedidos: Pedido[]) => pedidos.map((p) => p.qual);

// ---------- Banco ----------
const liberar = () => env.DB.prepare('UPDATE busca_osm SET ate = 0').run();
type Linha = Record<string, unknown>;
const linha = async (id: string) => (await env.DB.prepare('SELECT * FROM lugar WHERE id = ?').bind(id).first<Linha>())!;
const fila = async () => (await env.DB.prepare('SELECT * FROM busca_osm').all()).results;
const mudar = (id: string, campos: Linha) =>
  env.DB.prepare(
    `UPDATE lugar SET ${Object.keys(campos)
      .map((k) => `${k} = ?`)
      .join()} WHERE id = ?`,
  )
    .bind(...Object.values(campos), id)
    .run();
const semFicha = (l: Linha) => Object.fromEntries(Object.entries(l).filter(([k]) => !/^(horario|ficha_)/.test(k)));
const fimDaViagem = (c: Cenario, dia: string) =>
  env.DB.prepare('UPDATE viagem SET data_fim = ? WHERE id = ?').bind(dia, c.viagem).run();

// ---------- Cena ----------
let proximo = 0x5000;
const idNovo = () => `0x${(proximo++).toString(16)}:0x3`;
const barra = (nome = NOME) => linkDoLugar(nome, 12.3456, -45.6789).replace('0x0:0x0', idNovo());
const compartilhar = (nome: string) =>
  `https://maps.google.com/?q=${encodeURIComponent(`${nome}, Rua Fictícia, 1000-001 Lisboa, Portugal`).replaceAll('%20', '+')}&ftid=${idNovo()}`;
async function lugar(c: Cenario, mapsLink = barra()): Promise<string> {
  const r = await c.criador.pedir('POST', `${V(c.viagem)}/lugares`, { mapsLink, nome: 'Nome dado' });
  exigir(r, 201);
  return r.json!.id as string;
}
/** Um lugar já buscado antes deste PR: com tipo, ponto e referência, e sem ficha. */
const ANTIGO = {
  osm_lat: PONTO.lat,
  osm_lng: PONTO.lng,
  osm_tipo: 'museu',
  osm_wikidata: 'Q123',
  osm_estado: 'achou',
  osm_ref: 'W124',
  osm_em: 1000,
  osm_tentativas: 2,
};
async function antigo(c: Cenario, campos: Linha = {}): Promise<string> {
  const id = await lugar(c);
  await mudar(id, { ...ANTIGO, ...campos });
  return id;
}
const comFichaHa = (ms: number, horario: string | null = QUARTA) => ({ ficha_em: agora - ms, horario });
/** O que uma leitura dispara, com a fila solta. */
async function buscar(c: Cenario) {
  await liberar();
  await buscarPontos(COM_CHAVE as never, c.viagem, RELOGIO);
}
/** Busca até uma vez não pedir mais nada; devolve os pedidos de cada vez. */
async function buscarTudo(c: Cenario, pedidos: Pedido[]) {
  const vezes: Qual[][] = [];
  for (let i = 0; i < 20; i++) {
    const antes = pedidos.length;
    await buscar(c);
    if (pedidos.length === antes) return vezes;
    vezes.push(quais(pedidos.slice(antes)));
  }
  throw new Error('20 vezes e ainda há pendente');
}
/** O item como um membro o recebe, com a busca desligada. */
async function naLista(c: Cenario, id: string) {
  const r = await c.outro.pedir('GET', `${V(c.viagem)}/lugares`);
  exigir(r, 200);
  return (r.json as unknown as Linha[]).find((x) => x.id === id)!;
}

// ---------------------------------------------------------------------------------------------------------------------
describe('C50: lugar novo', () => {
  it.each([
    ['sem pino', () => compartilhar(NOME), [['busca'], ['raio', 'ficha']]],
    ['com pino', () => barra(), [['raio', 'ficha']]],
  ] as const)('C50: %s: o horário chega junto com o tipo, sem pedido a mais', async (_, link, esperados) => {
    const c = await cenario();
    const id = await lugar(c, link());
    expect(await naLista(c, id)).toMatchObject({ tipoLugar: null, horario: null });
    const pedidos = geoapify();
    expect(await buscarTudo(c, pedidos)).toEqual(esperados);
    expect(await naLista(c, id)).toMatchObject({ tipoLugar: 'museu', horario: TERCA });
    const l = await linha(id);
    expect(l).toMatchObject({ osm_ref: 'R700', horario: TERCA, ficha_tentativas: 0 });
    expect(l.ficha_em, 'a hora da ficha').toBeGreaterThanOrEqual(INICIO);
    expect(l.ficha_em).toBeLessThanOrEqual(agora);
  });

  it('C50: o horário vem de quem deu a referência: do vizinho escolhido, e não da ficha sem tipo', async () => {
    const c = await cenario();
    const id = await lugar(c);
    const pedidos = geoapify({
      ficha: () => ficha({ tourism: undefined, amenity: 'bank', opening_hours: 'Mo-Fr 08:00-15:00' }),
      vizinhos: () => ({
        features: [
          ...ficha({ osm_id: 801, osm_type: 'w', name: 'Loja Vizinha', opening_hours: 'Mo-Sa 09:00-19:00' }).features,
          ...ficha({ osm_id: 802, osm_type: 'w', opening_hours: QUARTA }).features,
        ],
      }),
    });
    expect(await buscarTudo(c, pedidos)).toEqual([['raio', 'ficha', 'vizinhos']]);
    expect(await linha(id)).toMatchObject({ osm_ref: 'W802', horario: QUARTA });
  });

  it('C50: ficha sem tipo e nenhum vizinho: a referência fica, e o horário dela também, sem pedido a mais', async () => {
    const c = await cenario();
    const id = await lugar(c);
    const pedidos = geoapify({ ficha: () => ficha({ tourism: undefined, amenity: 'bank', opening_hours: QUARTA }) });
    expect(await buscarTudo(c, pedidos)).toEqual([['raio', 'ficha', 'vizinhos']]);
    expect(await linha(id)).toMatchObject({ osm_estado: 'nao_achou', osm_ref: 'R700', horario: QUARTA });
  });

  it('C50: ficha sem horário: horario null, e a ficha não é pedida de novo', async () => {
    const c = await cenario();
    const id = await lugar(c);
    const pedidos = geoapify({ ficha: () => ficha({}) });
    expect(await buscarTudo(c, pedidos)).toEqual([['raio', 'ficha']]);
    expect(await naLista(c, id)).toMatchObject({ tipoLugar: 'museu', horario: null });
    expect((await linha(id)).ficha_em).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C51: lugar antigo', () => {
  it.each([
    ['achou', 'N12', '12', 'n'],
    ['achou', 'W124', '124', 'w'],
    ['nao_achou', 'R700', '700', 'r'],
  ])('C51: %s, com %s: um pedido pela referência, e só o horário muda', async (osm_estado, osm_ref, id_, tipo) => {
    const c = await cenario();
    const extra = osm_estado === 'nao_achou' ? { osm_tipo: null, osm_lat: null, osm_lng: null } : {};
    const id = await antigo(c, { osm_estado, osm_ref, ...extra });
    const antes = await linha(id);
    expect(antes).toMatchObject({ horario: null, ficha_em: null, ficha_tentou_em: null, ficha_tentativas: 0 });
    // A ficha diz outro tipo e outro Wikidata: nada disso entra.
    const pedidos = geoapify({
      horario: (p) =>
        ficha({
          osm_id: Number(p.q.osm_id),
          osm_type: p.q.osm_type,
          tourism: undefined,
          shop: 'books',
          wikidata: 'Q9',
          opening_hours: TERCA,
        }),
    });
    expect(await buscarTudo(c, pedidos)).toEqual([['horario']]);
    expect(pedidos[0]!.q).toMatchObject({ osm_id: id_, osm_type: tipo, features: 'details', apiKey: CHAVE });
    const depois = await linha(id);
    expect(semFicha(depois)).toEqual(semFicha(antes));
    expect(depois).toMatchObject({ horario: TERCA, ficha_tentativas: 0 });
    expect(depois.ficha_em).toBeGreaterThanOrEqual(INICIO);
    expect(await naLista(c, id)).toMatchObject({ horario: TERCA });
  });

  it('C51: sem osm_ref: nenhum pedido, e nada é escrito', async () => {
    const c = await cenario();
    const ids = [
      await antigo(c, { osm_ref: null }),
      await antigo(c, { osm_ref: null, osm_estado: 'nao_achou', osm_tipo: null }),
    ];
    const antes = await Promise.all(ids.map(linha));
    const pedidos = geoapify();
    await buscar(c);
    expect(pedidos).toEqual([]);
    expect(await Promise.all(ids.map(linha))).toEqual(antes);
    expect(await fila()).toEqual([{ id: 1, ate: 0 }]);
  });

  it('C51: a leitura da lista por um membro dispara a etapa, sem atrasar a resposta; estranho e ex-membro, não', async () => {
    const c = await cenario();
    const id = await antigo(c);
    await tirar(c);
    const pedidos = geoapify();
    for (const p of [c.estranho, c.ex]) {
      p.enviar = viaApp(COM_CHAVE);
      exigir(await p.pedir('GET', `${V(c.viagem)}/lugares`), 404, 'nao_encontrado');
    }
    expect(pedidos).toEqual([]);
    c.criador.enviar = viaApp(COM_CHAVE);
    const r = await c.criador.pedir('GET', `${V(c.viagem)}/lugares`);
    expect((r.json as unknown as Linha[])[0], 'a resposta é a de antes da busca').toMatchObject({ horario: null });
    expect(quais(pedidos)).toEqual(['horario']);
    expect(await linha(id)).toMatchObject({ horario: TERCA });
  });

  it('C51: a viagem já terminou, mas a ficha falta: busca uma vez', async () => {
    const c = await cenario();
    await fimDaViagem(c, '2027-01-10');
    const id = await antigo(c);
    expect(await buscarTudo(c, geoapify())).toEqual([['horario']]);
    expect(await linha(id)).toMatchObject({ horario: TERCA });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C52: falhas da etapa da ficha', () => {
  const falhas: [string, Responder][] = [
    ['status 500', () => new Response(null, { status: 500 })],
    ['status 429', () => new Response(null, { status: 429 })],
    ['resposta ilegível', () => new Response('<html>')],
    [
      'erro de rede',
      () => {
        throw new TypeError('Network connection lost.');
      },
    ],
    ['resposta vazia', () => ({ features: [] })],
    ['corpo sem nada', () => ({})],
    ['outro número', (p) => ficha({ osm_id: 999, osm_type: p.q.osm_type, opening_hours: TERCA })],
    ['o mesmo número em outro tipo', (p) => ficha({ osm_id: Number(p.q.osm_id), osm_type: 'n', opening_hours: TERCA })],
    ['ficha sem referência', () => ficha({ osm_id: undefined, osm_type: undefined, opening_hours: TERCA })],
  ];
  it.each(falhas)(
    'C52: %s: o horário antigo fica, só a tentativa conta, e de novo só depois de 1 hora',
    async (_, falhar) => {
      const c = await cenario();
      for (const campos of [{}, comFichaHa(31 * DIA)]) {
        const id = await antigo(c, campos);
        const antes = await linha(id);
        const ruins = geoapify({ horario: falhar });
        await buscar(c);
        expect(quais(ruins)).toEqual(['horario']);
        const depois = await linha(id);
        expect(depois).toEqual({
          ...antes,
          ficha_tentativas: 1,
          ficha_tentou_em: expect.any(Number) as number,
        });
        passar(HORA - MINUTO);
        await buscar(c);
        expect(ruins, '59 min depois').toHaveLength(1);
        vi.restoreAllMocks();
        const boas = geoapify();
        passar(2 * MINUTO);
        await buscar(c);
        expect(quais(boas), '1 hora depois').toEqual(['horario']);
        expect(await linha(id)).toMatchObject({ horario: TERCA, ficha_tentativas: 0 });
        vi.restoreAllMocks();
      }
    },
  );

  it.each([
    ['a ficha que falta', null],
    ['a renovação', 31 * DIA],
  ])(
    'C52: %s: depois da 5ª falha, para tudo até 30 dias depois da última; a 6ª falha espera outros 30',
    async (_, idade) => {
      const c = await cenario();
      await fimDaViagem(c, '2028-12-31');
      const id = await antigo(c, idade ? comFichaHa(idade) : {});
      const pedidos = geoapify({ horario: () => new Response(null, { status: 503 }) });
      for (let n = 1; n <= 5; n++) {
        await buscar(c);
        expect(pedidos, `tentativa ${n}`).toHaveLength(n);
        expect(await linha(id)).toMatchObject({ ficha_tentativas: n, horario: idade ? QUARTA : null });
        if (n < 5) passar(HORA + MINUTO);
      }
      const quinta = agora;
      const em = async (quando: number, total: number, rotulo: string) => {
        agora = quando;
        await buscar(c);
        expect(pedidos, rotulo).toHaveLength(total);
      };
      await em(quinta + HORA + MINUTO, 5, '1 hora depois da 5ª');
      await em(quinta + 2 * DIA, 5, '2 dias depois');
      await em(quinta + 30 * DIA - HORA, 5, '30 dias menos 1 hora');
      await em(quinta + 30 * DIA + HORA, 6, 'passados 30 dias');
      const sexta = agora;
      await em(sexta + HORA + MINUTO, 6, '1 hora depois da 6ª');
      await em(sexta + 30 * DIA - HORA, 6, '30 dias menos 1 hora depois da 6ª');
      expect(await linha(id), 'o horário antigo nunca sai').toMatchObject({ horario: idade ? QUARTA : null });
      vi.restoreAllMocks();
      const boas = geoapify();
      agora = sexta + 30 * DIA + HORA;
      expect(await buscarTudo(c, boas)).toEqual([['horario']]);
      expect(await linha(id)).toMatchObject({ horario: TERCA, ficha_tentativas: 0 });
    },
  );

  it('C52: um lugar parado depois de 5 falhas não segura a ficha dos outros', async () => {
    const c = await cenario();
    await antigo(c, { osm_ref: 'W1', ficha_tentativas: 5, ficha_tentou_em: agora - 2 * HORA });
    const outro = await antigo(c, { osm_ref: 'W2' });
    const pedidos = geoapify();
    expect(await buscarTudo(c, pedidos)).toEqual([['horario']]);
    expect(pedidos[0]!.q.osm_id).toBe('2');
    expect(await linha(outro)).toMatchObject({ horario: TERCA });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C53: renovação e ordem', () => {
  it.each([
    ['30 dias e 1 hora', 30 * DIA + HORA, '2027-01-20', true],
    ['menos de 30 dias', 30 * DIA - HORA, '2027-01-20', false],
    ['31 dias, no último dia da viagem', 31 * DIA, '2027-01-11', true],
    ['31 dias, com a viagem terminada', 31 * DIA, '2027-01-08', false],
  ] as const)('C53: ficha com %s', async (_, idade, fim, renova) => {
    const c = await cenario();
    await fimDaViagem(c, fim);
    const id = await antigo(c, comFichaHa(idade));
    const antes = await linha(id);
    const pedidos = geoapify();
    expect(await buscarTudo(c, pedidos)).toEqual(renova ? [['horario']] : []);
    const depois = await linha(id);
    if (!renova) return expect(depois).toEqual(antes);
    expect(depois).toMatchObject({ horario: TERCA, ficha_tentativas: 0 });
    expect(depois.ficha_em, 'a ficha é de agora').toBeGreaterThanOrEqual(INICIO);
    expect(semFicha(depois)).toEqual(semFicha(antes));
  });

  it('C53: a marca que sumiu do mapa vira null, e as tentativas zeram', async () => {
    const c = await cenario();
    const id = await antigo(c, {
      ...comFichaHa(31 * DIA),
      ficha_tentativas: 3,
      ficha_tentou_em: agora - 2 * HORA,
    });
    expect(await buscarTudo(c, geoapify({ horario: daPedida() }))).toEqual([['horario']]);
    expect(await linha(id)).toMatchObject({ horario: null, ficha_tentativas: 0 });
    expect(await naLista(c, id)).toMatchObject({ horario: null, tipoLugar: 'museu' });
  });

  it('C53: ordem: ponto e tipo, do lugar e da reserva; a ficha que falta; por último, a renovação', async () => {
    const c = await cenario();
    // Do que menos importa ao que mais importa, para a ordem de criação não ajudar.
    await antigo(c, { osm_ref: 'W31', ...comFichaHa(200 * DIA) });
    await antigo(c, { osm_ref: 'W32', ...comFichaHa(31 * DIA) });
    await antigo(c, { osm_ref: 'W21' });
    await antigo(c, { osm_ref: 'W22', osm_estado: 'nao_achou' });
    await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: compartilhar('Pousada Inventada') });
    await lugar(c, compartilhar(NOME));
    const pedidos = geoapify();
    const vezes = await buscarTudo(c, pedidos);
    expect(vezes.slice(0, 3).flat().sort(), 'primeiro, ponto e tipo').toEqual(['busca', 'busca', 'ficha', 'raio']);
    expect(vezes.slice(3), 'uma etapa por leitura').toEqual(Array.from({ length: 4 }, () => ['horario']));
    const refs = pedidos.filter((p) => p.qual === 'horario').map((p) => p.q.osm_id!);
    expect(refs.slice(0, 2).sort(), 'o que falta').toEqual(['21', '22']);
    expect(refs.slice(2).sort(), 'a renovação').toEqual(['31', '32']);
  });

  it('C53: com a viagem terminada, o que falta é buscado e a renovação não acontece', async () => {
    const c = await cenario();
    await fimDaViagem(c, '2027-01-08');
    await antigo(c, { osm_ref: 'W31', ...comFichaHa(200 * DIA) });
    await antigo(c, { osm_ref: 'W21' });
    const pedidos = geoapify();
    expect(await buscarTudo(c, pedidos)).toEqual([['horario']]);
    expect(pedidos[0]!.q.osm_id).toBe('21');
  });

  it.each([
    ['1 hora', 0, HORA],
    ['30 dias, na 5ª falha', 4, 30 * DIA],
  ])(
    'C53 (P426): a ficha que falta espera %s: a renovação das outras anda; vencida a espera, ela volta à frente',
    async (_, falhas, espera) => {
      const c = await cenario();
      await fimDaViagem(c, '2028-12-31');
      for (const n of [31, 32, 33]) await antigo(c, { osm_ref: `W${n}`, ...comFichaHa(n * DIA) });
      const falta = await antigo(c, {
        osm_ref: 'W21',
        ficha_tentativas: falhas,
        ficha_tentou_em: falhas ? agora - 2 * HORA : null,
      });
      let noAr = false;
      const pedidos = geoapify({
        horario: (p) => (p.q.osm_id === '21' && !noAr ? new Response(null, { status: 503 }) : daPedida(TERCA)(p)),
      });
      const vez = async () => {
        const antes = pedidos.length;
        await buscar(c);
        return pedidos.slice(antes).map((p) => p.q.osm_id);
      };
      const RENOVACAO = [expect.stringMatching(/^3[123]$/)];
      expect(await vez(), 'a que falta vai primeiro').toEqual(['21']);
      expect(await linha(falta)).toMatchObject({ ficha_tentativas: falhas + 1, ficha_em: null });
      const falhou = agora;
      expect(await vez(), 'logo depois da falha').toEqual(RENOVACAO);
      agora = falhou + espera - 2 * MINUTO;
      expect(await vez(), 'pouco antes de vencer').toEqual(RENOVACAO);
      agora = falhou + espera + MINUTO;
      noAr = true;
      expect(await vez(), 'vencida a espera, com renovação ainda pendente').toEqual(['21']);
      expect(await linha(falta)).toMatchObject({ horario: TERCA, ficha_tentativas: 0 });
      expect(await vez(), 'e a renovação continua').toEqual(RENOVACAO);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------------------
describe('C53 (C26): a fila única vale para a ficha', () => {
  it('C26: seis leituras ao mesmo tempo: um pedido só, e a tentativa conta uma vez', async () => {
    const c = await cenario();
    for (const falha of [false, true]) {
      const id = await antigo(c);
      const pedidos = geoapify({
        horario: async (p) => {
          await new Promise((ok) => setTimeout(ok, 30));
          return falha ? new Response(null, { status: 500 }) : daPedida(TERCA)(p);
        },
      });
      await liberar();
      await Promise.all(Array.from({ length: 6 }, () => buscarPontos(COM_CHAVE as never, c.viagem, RELOGIO)));
      expect(quais(pedidos)).toEqual(['horario']);
      expect(await linha(id)).toMatchObject(
        falha ? { horario: null, ficha_tentativas: 1 } : { horario: TERCA, ficha_tentativas: 0 },
      );
      vi.restoreAllMocks();
    }
  });

  it('C26: vários lugares, leituras seguidas sem soltar a fila à mão: um pedido por vez, com 0,5 s, cada lugar uma vez', async () => {
    const c = await cenario();
    for (const n of [41, 42, 43]) await antigo(c, { osm_ref: `W${n}` });
    const inicios: number[] = [];
    const pedidos = geoapify({
      horario: (p) => {
        inicios.push(agora);
        passar(100);
        return daPedida(TERCA)(p);
      },
    });
    for (let i = 0; i < 20; i++) {
      await Promise.all([1, 2, 3].map(() => buscarPontos(COM_CHAVE as never, c.viagem, RELOGIO)));
      passar(200);
    }
    expect(pedidos.map((p) => p.q.osm_id).sort()).toEqual(['41', '42', '43']);
    expect(pedidos.map((p) => p.abertos)).toEqual([0, 0, 0]);
    for (const i of [1, 2]) expect(inicios[i]! - inicios[i - 1]!).toBeGreaterThanOrEqual(500);
    // Solta: não espera os 25 s da vez.
    expect(inicios[2]! - inicios[0]!).toBeLessThan(5000);
  });

  it('C26: com a vez de outro em curso, a ficha espera', async () => {
    const c = await cenario();
    await antigo(c);
    await env.DB.prepare('UPDATE busca_osm SET ate = ?')
      .bind(agora + 15_000)
      .run();
    const pedidos = geoapify();
    await buscarPontos(COM_CHAVE as never, c.viagem, RELOGIO);
    expect(pedidos).toEqual([]);
  });

  it('C26 (C37): a falha não solta a fila: a leitura logo depois não busca nem outro lugar; passados os 25 s, busca', async () => {
    const c = await cenario();
    for (const n of [61, 62]) await antigo(c, { osm_ref: `W${n}` });
    const pedidos = geoapify({ horario: () => new Response(null, { status: 500 }) });
    await buscar(c);
    passar(1000);
    await buscarPontos(COM_CHAVE as never, c.viagem, RELOGIO);
    expect(pedidos).toHaveLength(1);
    passar(25_000);
    await buscarPontos(COM_CHAVE as never, c.viagem, RELOGIO);
    expect(pedidos.map((p) => p.q.osm_id).sort()).toEqual(['61', '62']);
  });

  it.each([
    ['falha', () => new Response(null, { status: 500 })],
    ['responde sem horário', daPedida()],
  ] as [string, Responder][])(
    'C52 (P287): a resposta que demora mais que a vez e %s não desfaz a ficha que outra leitura já gravou',
    async (_, atrasada) => {
      const c = await cenario();
      const id = await antigo(c);
      let soltar = () => undefined as void;
      const presa = new Promise<void>((ok) => (soltar = ok));
      let vez = 0;
      const pedidos = geoapify({
        horario: async (p) => {
          if (++vez > 1) return daPedida(TERCA)(p);
          await presa;
          return atrasada(p);
        },
      });
      const primeira = buscar(c);
      await vi.waitFor(() => expect(pedidos).toHaveLength(1));
      passar(HORA + MINUTO);
      await buscar(c);
      expect(pedidos).toHaveLength(2);
      const gravada = await linha(id);
      expect(gravada).toMatchObject({ horario: TERCA, ficha_tentativas: 0 });
      soltar();
      await primeira;
      expect(await linha(id)).toEqual(gravada);
    },
  );

  it('Restrições: sem nada pendente, a leitura não escreve nada', async () => {
    const c = await cenario();
    const ids = [
      await antigo(c, comFichaHa(5 * DIA)),
      await antigo(c, comFichaHa(5 * DIA, null)),
      await antigo(c, { osm_ref: null }),
      // Ainda na espera de 1 hora.
      await antigo(c, { ficha_tentativas: 1, ficha_tentou_em: agora - MINUTO }),
    ];
    const pedidos = geoapify();
    const antes = [await fila(), ...(await Promise.all(ids.map(linha)))];
    const escritas: string[] = [];
    const preparar = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, 'prepare').mockImplementation((sql: string) => {
      if (!/^\s*(select|with)\b/i.test(sql)) escritas.push(sql);
      return preparar(sql);
    });
    const comEspia = { ...COM_CHAVE, DB: env.DB };
    await buscarPontos(comEspia as never, c.viagem, RELOGIO);
    expect(pedidos).toEqual([]);
    expect(escritas).toEqual([]);
    expect([await fila(), ...(await Promise.all(ids.map(linha)))]).toEqual(antes);
    // Controle: com a espera vencida, busca, e o espião vê as escritas.
    passar(HORA);
    await buscarPontos(comEspia as never, c.viagem, RELOGIO);
    expect(quais(pedidos)).toEqual(['horario']);
    expect(escritas.length).toBeGreaterThan(0);
  });

  it('Borda: lugar excluído durante a etapa da ficha: nada é gravado, e o seguinte é buscado', async () => {
    const c = await cenario();
    const id = await antigo(c, { osm_ref: 'W51' });
    const pedidos = geoapify({
      horario: async (p) => {
        if (p.q.osm_id === '51') exigir(await c.criador.pedir('DELETE', `${V(c.viagem)}/lugares/${id}`), 204);
        return daPedida(TERCA)(p);
      },
    });
    await buscar(c);
    expect(await linha(id)).toBeNull();
    const outro = await antigo(c, { osm_ref: 'W52' });
    await buscar(c);
    expect(pedidos.map((p) => p.q.osm_id)).toEqual(['51', '52']);
    expect(await linha(outro)).toMatchObject({ horario: TERCA });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('Limite, API e chave', () => {
  /** Horário legível com este tamanho exato. */
  const comTamanho = (n: number) => `${'Mo-Fr 09:00-17:00; '.repeat(40).slice(0, n - 5)}PH of`.slice(0, n);

  it('C54: 500 caracteres são gravados como vieram; 501 viram null, nunca cortados; nas duas etapas', async () => {
    const c = await cenario();
    for (const [n, fica] of [
      [500, true],
      [501, false],
    ] as const) {
      const texto = comTamanho(n);
      expect(texto).toHaveLength(n);
      const ids = [await lugar(c), await antigo(c), await antigo(c, comFichaHa(31 * DIA))];
      const pedidos = geoapify({ ficha: () => ficha({ opening_hours: texto }), horario: daPedida(texto) });
      expect((await buscarTudo(c, pedidos)).flat().sort(), `${n}: não é pedido de novo`).toEqual([
        'ficha',
        'horario',
        'horario',
        'raio',
      ]);
      for (const id of ids) {
        expect((await linha(id)).horario, `${n}`).toBe(fica ? texto : null);
        expect((await linha(id)).ficha_em).toBeGreaterThanOrEqual(INICIO);
      }
      vi.restoreAllMocks();
    }
  });

  it('API: horario no corpo de POST e PATCH: 400 corpo_invalido, e nada muda', async () => {
    const c = await cenario();
    const id = await antigo(c, comFichaHa(DIA));
    const antes = await linha(id);
    for (const horario of [TERCA, null, '']) {
      const novo = { mapsLink: barra(), nome: 'X', horario };
      exigir(await c.criador.pedir('POST', `${V(c.viagem)}/lugares`, novo), 400, 'corpo_invalido', 'POST');
      const mudanca = { nome: 'X', horario };
      const r = await c.criador.pedir('PATCH', `${V(c.viagem)}/lugares/${id}`, mudanca);
      exigir(r, 400, 'corpo_invalido', 'PATCH');
      exigir(await c.criador.pedir('PATCH', `${V(c.viagem)}/lugares/${id}`, { horario }), 400, 'corpo_invalido');
    }
    expect(await linha(id)).toEqual(antes);
    exigir(await c.criador.pedir('PATCH', `${V(c.viagem)}/lugares/${id}`, { nome: 'Outro' }), 200);
    expect(await naLista(c, id), 'renomear não mexe no horário').toMatchObject({ nome: 'Outro', horario: QUARTA });
  });

  it('C59 (C32): a chave e o endereço do pedido da ficha não aparecem em log, com sucesso ou falha', async () => {
    const c = await cenario();
    const registro: string[] = [];
    const emTexto = (x: unknown): string =>
      x instanceof Error
        ? `${x.name} ${x.message} ${x.stack} ${emTexto(x.cause)}`
        : typeof x === 'object' && x !== null
          ? JSON.stringify(x)
          : String(x);
    const URL_COM_CHAVE = `${FALSO}/v2/place-details?apiKey=${CHAVE}`;
    const respostas: Responder[] = [
      () => {
        throw new TypeError(`fetch failed: ${URL_COM_CHAVE}`, { cause: new Error(URL_COM_CHAVE) });
      },
      () => Response.json({ message: `Invalid apiKey ${CHAVE}` }, { status: 401 }),
      () => new Response(`<html>${CHAVE}`),
      daPedida(TERCA),
    ];
    for (const horario of respostas) {
      await antigo(c);
      const pedidos = geoapify({ horario });
      for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
        vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void registro.push(a.map(emTexto).join(' ')));
      await buscar(c);
      vi.restoreAllMocks();
      expect(pedidos[0]!.q.apiKey, 'a chave foi usada').toBe(CHAVE);
      const r = await c.outro.pedir('GET', `${V(c.viagem)}/lugares`);
      expect(r.texto).not.toContain(CHAVE);
      expect(r.texto).not.toContain('geoapify');
    }
    expect(registro.filter((l) => l.includes(CHAVE) || l.includes('geoapify.falso'))).toEqual([]);
  });
});
