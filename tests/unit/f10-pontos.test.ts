import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/worker/index';
import {
  cenario,
  criarReserva,
  editarReserva,
  exigir,
  linkDoLugar,
  R,
  tirar,
  V,
  viaApp,
  type Cenario,
  type Env,
} from './f03-apoio';
import type { Pessoa } from './f14-apoio';

// F10, PR 3, pela API: a busca do ponto e do tipo depois da leitura (C21 a C27, C31, C32 e os casos de borda) e os campos
// novos das respostas. Funções puras (C28): tests/scripts/f10-ponto-osm.test.ts; tela: tests/e2e/f10-tipo*.spec.ts.
// A Geoapify falsa é um espião no fetch do isolado (o Worker roda no mesmo): anota o começo e o fim de cada pedido e
// recusa qualquer outro endereço. A chave falsa vai no `env` do pedido. Lugares e coordenadas inventados ou aproximados.

vi.setConfig({ testTimeout: 60_000 });

const CHAVE = 'chave-falsa-geoapify-vitest';
const FALSO = 'http://geoapify.falso.test';
const COM_CHAVE = { ...env, GEOAPIFY_KEY: CHAVE } as unknown as Env;
const HORA = 3_600_000;

beforeEach(() => liberar());
afterEach(() => void vi.restoreAllMocks());

// ---------- Geoapify falsa ----------
interface Pedido {
  /** `endereco`: o pedido do endereço (P277), que se distingue da busca pelo nome por `limit=1`. */
  qual: 'endereco' | 'busca' | 'vizinhos';
  url: URL;
  /** O `text` do pedido do endereço ou do pedido 1. */
  texto: string;
  cabecalhos: Headers;
  inicio: number;
  fim: number | null;
}
type Responder = (p: Pedido, sinal: AbortSignal | null) => unknown;
/** `responder` devolve o corpo em JSON, uma Response, ou lança. */
function geoapify(responder: Responder = achar): Pedido[] {
  const pedidos: Pedido[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada, init) => {
    const req = entrada instanceof Request ? entrada : null;
    const url = new URL(req ? req.url : String(entrada));
    if (url.origin !== FALSO) throw new Error(`pedido para fora: ${url.origin}`);
    const p: Pedido = {
      qual: url.pathname === '/v2/places' ? 'vizinhos' : url.searchParams.get('limit') === '1' ? 'endereco' : 'busca',
      url,
      texto: url.searchParams.get('text') ?? '',
      cabecalhos: new Headers(init?.headers ?? req?.headers),
      inicio: Date.now(),
      fim: null,
    };
    pedidos.push(p);
    try {
      const r = await responder(p, init?.signal ?? req?.signal ?? null);
      return r instanceof Response ? r : Response.json(r);
    } finally {
      p.fim = Date.now();
    }
  });
  return pedidos;
}
/** Demora `ms`, ou até o app desistir. */
const demorar = (ms: number, sinal: AbortSignal | null) =>
  new Promise<void>((ok, falha) => {
    const t = setTimeout(ok, ms);
    sinal?.addEventListener('abort', () => {
      clearTimeout(t);
      falha(sinal.reason as Error);
    });
  });

const PONTO = { lat: 38.71234, lng: -9.13456 };
const resultado = (nome: string, extra: Record<string, unknown> = {}) => ({
  results: [
    {
      name: nome,
      other_names: {},
      result_type: 'amenity',
      category: 'tourism',
      postcode: '1000-001',
      lat: PONTO.lat,
      lon: PONTO.lng,
      ...extra,
    },
  ],
});
const vizinhos = (...marcas: Record<string, unknown>[]) => ({
  features: marcas.map((raw, i) => ({
    properties: { datasource: { raw: { osm_id: 123 + i, osm_type: 'w', ...raw } } },
  })),
});
const nada = (p: Pedido) => (p.qual === 'vizinhos' ? { features: [] } : { results: [] });
/** Acha qualquer nome pedido, e um museu com cada nome usado aqui; pelo endereço, nada. */
const achar: Responder = (p) =>
  p.qual === 'endereco'
    ? { results: [] }
    : p.qual === 'busca'
      ? resultado(p.texto.split(',')[0]!)
      : vizinhos(
          ...['Museu Inventado', 'Museu Novo', ...Array.from({ length: 12 }, (_, i) => `Museu ${i}`)].map((name) => ({
            name,
            tourism: 'museum',
            wikidata: 'Q123',
          })),
        );

// ---------- Banco ----------
/** Solta a fila, como se os 25 s da vez tivessem passado. */
const liberar = () => env.DB.prepare('UPDATE busca_osm SET ate = 0').run();
const fila = () =>
  env.DB.prepare('SELECT * FROM busca_osm')
    .all()
    .then((r) => r.results);
interface Colunas {
  osm_lat: number | null;
  osm_lng: number | null;
  osm_ref: string | null;
  osm_wikidata: string | null;
  osm_estado: string | null;
  osm_em: number | null;
  osm_tentativas: number;
}
const colunas = async (tabela: 'lugar' | 'reserva', id: string) =>
  (await env.DB.prepare(
    `SELECT osm_lat, osm_lng, osm_ref, osm_wikidata, osm_estado, osm_em, osm_tentativas FROM ${tabela} WHERE id = ?`,
  )
    .bind(id)
    .first<Colunas>())!;
const VAZIAS: Colunas = {
  osm_lat: null,
  osm_lng: null,
  osm_ref: null,
  osm_wikidata: null,
  osm_estado: null,
  osm_em: null,
  osm_tentativas: 0,
};
const ultimaTentativaHa = (id: string, ms: number) =>
  env.DB.prepare('UPDATE lugar SET osm_em = ? WHERE id = ?')
    .bind(Date.now() - ms, id)
    .run();

// ---------- Cena ----------
let proximo = 0x2000;
const idNovo = () => `0x${(proximo++).toString(16)}:0x2`;
/** Sem número: só a busca pelo nome. Com número e CEP, o pedido do endereço vem antes (C28b). */
const texto = (nome: string) => `${nome}, Rua Fictícia, 1000-001 Lisboa, Portugal`;
const comNumero = (nome: string) => `${nome}, Rua Fictícia 10, 1000-001 Lisboa, Portugal`;
const compartilhar = (t: string) =>
  `https://maps.google.com/?q=${encodeURIComponent(t).replaceAll('%20', '+')}&ftid=${idNovo()}`;
const barra = (nome: string) => linkDoLugar(nome, 12.3456, -45.6789).replace('0x0:0x0', idNovo());

/** O cenário da F03, em que `outro` lê com a busca ligada; os demais, sem chave, só escrevem. */
async function cena(): Promise<Cenario & { leitor: Pessoa }> {
  const c = await cenario();
  c.outro.enviar = viaApp(COM_CHAVE);
  return { ...c, leitor: c.outro };
}
async function lugar(c: Cenario, mapsLink: string, nome = 'Nome dado', viagem = c.viagem): Promise<string> {
  const r = await c.criador.pedir('POST', `${V(viagem)}/lugares`, { mapsLink, nome });
  exigir(r, 201);
  return r.json!.id as string;
}
const reserva = (c: Cenario, t: string) =>
  criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', titulo: 'Pousada', mapsLink: compartilhar(t) });
type Item = Record<string, unknown> & { id: string };
/** Lê a lista e espera a busca disparada por ela terminar. */
async function ler(p: Pessoa, viagem: string, rota: 'lugares' | 'reservas' = 'lugares'): Promise<Item[]> {
  const r = await p.pedir('GET', `${V(viagem)}/${rota}`);
  exigir(r, 200);
  return r.json as unknown as Item[];
}
const um = async (p: Pessoa, viagem: string, id: string, rota: 'lugares' | 'reservas' = 'lugares') =>
  (await ler(p, viagem, rota)).find((x) => x.id === id)!;

describe('Banco: migração 0010', () => {
  it('Interface: colunas osm_* da reserva e a tabela busca_osm', async () => {
    const info = async (t: string) =>
      (
        await env.DB.prepare(
          `SELECT name, lower(type) AS tipo, "notnull" AS n FROM pragma_table_info('${t}') ORDER BY name`,
        ).all<{ name: string; tipo: string; n: number }>()
      ).results;
    expect((await info('reserva')).filter((x) => x.name.startsWith('osm_'))).toEqual([
      { name: 'osm_em', tipo: 'integer', n: 0 },
      { name: 'osm_estado', tipo: 'text', n: 0 },
      { name: 'osm_lat', tipo: 'real', n: 0 },
      { name: 'osm_lng', tipo: 'real', n: 0 },
      { name: 'osm_ref', tipo: 'text', n: 0 },
      { name: 'osm_tentativas', tipo: 'integer', n: 1 },
      { name: 'osm_wikidata', tipo: 'text', n: 0 },
    ]);
    expect((await info('busca_osm')).map((x) => [x.name, x.tipo])).toEqual([
      ['ate', 'integer'],
      ['id', 'integer'],
    ]);
    expect(await fila()).toHaveLength(1);
  });
});

describe('C21 e C22: lugares', () => {
  it('C21: sem pino: a leitura seguinte traz pontoAproximado e tipoLugar; ponto continua null e lugarMaps não muda', async () => {
    const c = await cena();
    const t = texto('Museu Inventado');
    const id = await lugar(c, compartilhar(t), 'Passeio de domingo');
    const pedidos = geoapify();
    const antes = await um(c.leitor, c.viagem, id);
    expect(antes).toMatchObject({ ponto: null, lugarMaps: t, pontoAproximado: null, tipoLugar: null });
    const depois = await um(c.leitor, c.viagem, id);
    expect(depois).toEqual({ ...antes, pontoAproximado: PONTO, tipoLugar: 'museu' });
    expect(await colunas('lugar', id)).toMatchObject({ osm_estado: 'achou', osm_ref: 'W123', osm_wikidata: 'Q123' });

    // Os dois pedidos, como a Interface manda, sem nada da pessoa.
    expect(pedidos.map((p) => p.qual)).toEqual(['busca', 'vizinhos']);
    const [busca, perto] = pedidos as [Pedido, Pedido];
    expect(busca.url.pathname).toBe('/v1/geocode/search');
    expect(Object.fromEntries(busca.url.searchParams)).toMatchObject({
      text: 'Museu Inventado, 1000-001 Lisboa',
      lang: 'pt',
      limit: '5',
      apiKey: CHAVE,
    });
    expect(perto.url.searchParams.get('limit')).toBe('40');
    expect(perto.url.searchParams.get('categories')!.split(',').sort()).toEqual(
      'tourism,entertainment,catering,commercial,accommodation,leisure,heritage,religion'.split(',').sort(),
    );
    expect(perto.url.searchParams.get('filter')).toBe(`circle:${PONTO.lng},${PONTO.lat},150`);
    for (const p of pedidos) {
      for (const h of ['cookie', 'x-conta', 'cf-connecting-ip', 'origin', 'referer'])
        expect(p.cabecalhos.has(h), h).toBe(false);
      expect(decodeURIComponent(p.url.href)).not.toMatch(/Passeio|Criador|2027|Lisboa.*Lisboa/);
      expect(p.url.href).not.toContain(c.viagem);
    }
  });

  it('C21: ponto achado e tipo não: grava o ponto, com o tipo null, e não busca de novo', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    const pedidos = geoapify((p) =>
      p.qual === 'busca' ? achar(p, null) : vizinhos({ name: 'Banco', amenity: 'bank' }),
    );
    await ler(c.leitor, c.viagem);
    expect(await um(c.leitor, c.viagem, id)).toMatchObject({ pontoAproximado: PONTO, tipoLugar: null });
    expect((await colunas('lugar', id)).osm_estado).toBe('achou');
    await liberar();
    await ler(c.leitor, c.viagem);
    expect(pedidos).toHaveLength(2);
  });

  it('Interface: a resposta em features também serve', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    geoapify((p) =>
      p.qual === 'busca' ? { features: [{ properties: resultado('Museu Inventado').results[0] }] } : achar(p, null),
    );
    await ler(c.leitor, c.viagem);
    expect(await um(c.leitor, c.viagem, id)).toMatchObject({ pontoAproximado: PONTO, tipoLugar: 'museu' });
  });

  it('C22: com pino: um pedido só, em volta do pino e com o nome do link, não o renomeado; ganha só o tipo', async () => {
    const c = await cena();
    const id = await lugar(c, barra('Museu Inventado'), 'Café Exemplo');
    const pedidos = geoapify(() =>
      vizinhos({ name: 'Café Exemplo', amenity: 'cafe' }, { name: 'Museu Inventado', tourism: 'museum' }),
    );
    const antes = await um(c.leitor, c.viagem, id);
    const depois = await um(c.leitor, c.viagem, id);
    expect(antes.ponto).toEqual({ lat: 12.3456, lng: -45.6789 });
    expect(depois).toEqual({ ...antes, pontoAproximado: null, tipoLugar: 'museu' });
    expect(pedidos.map((p) => p.qual)).toEqual(['vizinhos']);
    expect(pedidos[0]!.url.searchParams.get('filter')).toBe('circle:-45.6789,12.3456,150');
    expect(await colunas('lugar', id)).toMatchObject({ osm_estado: 'achou', osm_ref: 'W124', osm_lat: null });
  });

  it('C22: com pino e sem tipo: nao_achou; pino solto: nao_achou sem pedido; nenhum dos dois volta a ser buscado', async () => {
    const c = await cena();
    const comPino = await lugar(c, barra('Museu Inventado'));
    const solto = await lugar(c, 'https://maps.google.com/?q=12.3456,-45.6789', 'Museu Inventado');
    const pedidos = geoapify(nada);
    for (let i = 0; i < 3; i++) {
      await ler(c.leitor, c.viagem);
      await liberar();
    }
    expect(pedidos.map((p) => p.qual)).toEqual(['vizinhos']);
    for (const id of [comPino, solto]) {
      expect((await colunas('lugar', id)).osm_estado).toBe('nao_achou');
      expect(await um(c.leitor, c.viagem, id)).toMatchObject({ pontoAproximado: null, tipoLugar: null });
    }
  });
});

describe('C23: reservas', () => {
  it('C23: já gravada só com nome e endereço ganha o ponto sem ninguém editá-la; a versao não muda e a edição aberta antes é aceita', async () => {
    const c = await cena();
    const id = await reserva(c, texto('Pousada Inventada'));
    const pedidos = geoapify();
    const antes = await um(c.leitor, c.viagem, id, 'reservas');
    expect(antes).toMatchObject({ ponto: null, pontoAproximado: null });
    const depois = await um(c.leitor, c.viagem, id, 'reservas');
    expect(depois).toEqual({ ...antes, pontoAproximado: PONTO });
    expect(depois).not.toHaveProperty('tipoLugar');
    // O pedido 2 é só para lugar.
    expect(pedidos.map((p) => p.qual)).toEqual(['busca']);
    exigir(
      await c.autor.pedir('PATCH', R(c.viagem, id), { versao: antes.versao, titulo: 'Editada com a tela antiga' }),
      200,
    );
    expect(await um(c.leitor, c.viagem, id, 'reservas')).toMatchObject({ pontoAproximado: PONTO });
  });

  it('Interface: ler as reservas também busca os lugares, que vêm antes; reserva com pino ou sem link não é buscada', async () => {
    const c = await cena();
    await reserva(c, texto('Pousada Inventada'));
    await criarReserva(c.autor, c.viagem, { tipo: 'evento', mapsLink: barra('Museu Novo') });
    await criarReserva(c.autor, c.viagem);
    await lugar(c, compartilhar(texto('Museu 1')));
    await lugar(c, compartilhar(texto('Museu 2')));
    const ordem = (await ler(c.criador, c.viagem)).map((l) => String(l.lugarMaps).split(',')[0]);
    const pedidos = geoapify();
    await ler(c.leitor, c.viagem, 'reservas');
    const nomes = pedidos.filter((p) => p.qual === 'busca').map((p) => p.texto.split(',')[0]);
    expect(nomes).toEqual([...ordem, 'Pousada Inventada']);
    expect(pedidos).toHaveLength(5);
  });
});

describe('C24: não achou, falhou ou está desligada', () => {
  it('C24: o serviço responde e nada serve: nao_achou, sem o pedido 2, e nenhuma leitura busca de novo', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    const pedidos = geoapify(() => resultado('Teatro Exemplo', { postcode: '9999-999' }));
    await ler(c.leitor, c.viagem);
    expect((await colunas('lugar', id)).osm_estado).toBe('nao_achou');
    await liberar();
    await ultimaTentativaHa(id, 1000 * HORA);
    await ler(c.leitor, c.viagem);
    expect(pedidos.map((p) => p.qual)).toEqual(['busca']);
  });

  const falhas: [string, Responder][] = [
    ...[401, 403, 429, 500, 503].map((s): [string, Responder] => [
      `status ${s}`,
      () => Response.json(resultado('Museu Inventado'), { status: s }),
    ]),
    ['resposta ilegível', () => new Response('<html>')],
    [
      'erro de rede',
      () => {
        throw new TypeError('Network connection lost.');
      },
    ],
  ];
  it.each(falhas)('C24: %s: continua pendente, com uma tentativa, e a vez termina ali', async (_, responder) => {
    const c = await cena();
    const ids = [
      await lugar(c, compartilhar(texto('Museu Inventado'))),
      await lugar(c, compartilhar(texto('Museu Novo'))),
    ];
    const pedidos = geoapify(responder);
    await ler(c.leitor, c.viagem);
    expect(pedidos).toHaveLength(1);
    const linhas = await Promise.all(ids.map((id) => colunas('lugar', id)));
    expect(linhas.map((l) => l.osm_estado)).toEqual([null, null]);
    expect(linhas.map((l) => l.osm_tentativas).sort()).toEqual([0, 1]);
  });

  it('C24: o pedido 2 falha: nada é gravado, nem o ponto, e o lugar continua pendente', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    geoapify((p) => (p.qual === 'busca' ? achar(p, null) : new Response(null, { status: 500 })));
    await ler(c.leitor, c.viagem);
    expect(await colunas('lugar', id)).toEqual({ ...VAZIAS, osm_em: expect.any(Number) as number, osm_tentativas: 1 });
  });

  it('C24: tenta de novo só depois de 1 hora, no máximo 5 vezes', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    const pedidos = geoapify(() => new Response(null, { status: 503 }));
    for (let n = 1; n <= 5; n++) {
      await liberar();
      await ler(c.leitor, c.viagem);
      expect(pedidos, `tentativa ${n}`).toHaveLength(n);
      expect((await colunas('lugar', id)).osm_tentativas).toBe(n);
      await liberar();
      await ultimaTentativaHa(id, HORA - 60_000);
      await ler(c.leitor, c.viagem);
      expect(pedidos, `59 min depois da tentativa ${n}`).toHaveLength(n);
      await ultimaTentativaHa(id, HORA + 60_000);
    }
    await liberar();
    await ler(c.leitor, c.viagem);
    expect(pedidos, 'sexta vez').toHaveLength(5);
  });

  it('C24: depois da falha, a nova tentativa que acha grava o ponto', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    geoapify(() => new Response(null, { status: 503 }));
    await ler(c.leitor, c.viagem);
    vi.restoreAllMocks();
    await liberar();
    await ultimaTentativaHa(id, HORA + 60_000);
    geoapify();
    await ler(c.leitor, c.viagem);
    expect(await um(c.leitor, c.viagem, id)).toMatchObject({ pontoAproximado: PONTO, tipoLugar: 'museu' });
  });

  it('C24: sem chave ou sem endereço: nenhum pedido, nenhuma tentativa gasta, e a fila fica como estava', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    const pedidos = geoapify();
    const antes = await fila();
    for (const e of [
      { ...COM_CHAVE, GEOAPIFY_KEY: undefined },
      { ...COM_CHAVE, GEOAPIFY_KEY: '' },
      { ...COM_CHAVE, GEOAPIFY_URL: undefined },
      { ...COM_CHAVE, GEOAPIFY_URL: '' },
    ]) {
      c.leitor.enviar = viaApp(e as unknown as Env);
      await ler(c.leitor, c.viagem);
    }
    expect(pedidos).toEqual([]);
    expect(await colunas('lugar', id)).toEqual(VAZIAS);
    expect(await fila()).toEqual(antes);
    // Controle: com os dois, busca.
    c.leitor.enviar = viaApp(COM_CHAVE);
    await ler(c.leitor, c.viagem);
    expect(pedidos).toHaveLength(2);
  });
});

describe('C28b (P277): o endereço antes do nome', () => {
  const PREDIO = { lat: 38.75432, lng: -9.17654 };
  /** O prédio do endereço pedido, com outro nome: é o da loja ao lado, e não pode valer para nada. */
  const predio = (extra: Record<string, unknown> = {}) =>
    resultado('Loja Vizinha', {
      result_type: 'building',
      category: null,
      housenumber: '10',
      lat: PREDIO.lat,
      lon: PREDIO.lng,
      ...extra,
    });
  const comPredio =
    (resposta: unknown): Responder =>
    (p, sinal) =>
      p.qual === 'endereco' ? resposta : achar(p, sinal);

  it('C28b: lugar: endereço aceito dá o ponto, sem buscar pelo nome; o tipo sai do nome pedido, não do nome do resultado', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(comNumero('Museu Inventado')), 'Passeio de domingo');
    const pedidos = geoapify((p) =>
      p.qual === 'vizinhos'
        ? vizinhos({ name: 'Loja Vizinha', shop: 'books' }, { name: 'Museu Inventado', tourism: 'museum' })
        : predio(),
    );
    const antes = await um(c.leitor, c.viagem, id);
    expect(await um(c.leitor, c.viagem, id)).toEqual({ ...antes, pontoAproximado: PREDIO, tipoLugar: 'museu' });
    expect(antes.ponto).toBeNull();
    expect(await colunas('lugar', id)).toMatchObject({ osm_estado: 'achou', osm_ref: 'W124' });

    expect(pedidos.map((p) => p.qual)).toEqual(['endereco', 'vizinhos']);
    const [endereco, perto] = pedidos as [Pedido, Pedido];
    expect(endereco.url.pathname).toBe('/v1/geocode/search');
    expect(Object.fromEntries(endereco.url.searchParams)).toMatchObject({
      text: 'Rua Fictícia 10, 1000-001 Lisboa, Portugal',
      lang: 'pt',
      limit: '1',
      format: 'json',
      apiKey: CHAVE,
    });
    expect(perto.url.searchParams.get('filter')).toBe(`circle:${PREDIO.lng},${PREDIO.lat},150`);
    await liberar();
    await ler(c.leitor, c.viagem);
    expect(pedidos, 'não busca de novo').toHaveLength(2);
  });

  it('C28b: reserva: endereço aceito dá o ponto num pedido só, e a versao não muda', async () => {
    const c = await cena();
    const id = await reserva(c, comNumero('Pousada Inventada'));
    const pedidos = geoapify(comPredio(predio()));
    const antes = await um(c.leitor, c.viagem, id, 'reservas');
    expect(await um(c.leitor, c.viagem, id, 'reservas')).toEqual({ ...antes, pontoAproximado: PREDIO });
    expect(pedidos.map((p) => p.qual)).toEqual(['endereco']);
  });

  it.each([
    ['nenhum resultado', { results: [] }],
    ['outro CEP', predio({ postcode: '1000-002' })],
    ['outro número', predio({ housenumber: '12' })],
    ['sem número', predio({ housenumber: undefined })],
    ['rua', predio({ result_type: 'street' })],
  ])('C28b: endereço recusado (%s): busca pelo nome, no lugar e na reserva', async (_, resposta) => {
    const c = await cena();
    const doLugar = await lugar(c, compartilhar(comNumero('Museu Inventado')));
    const daReserva = await reserva(c, comNumero('Pousada Inventada'));
    const pedidos = geoapify(comPredio(resposta));
    await ler(c.leitor, c.viagem);
    expect(pedidos.map((p) => p.qual)).toEqual(['endereco', 'busca', 'vizinhos', 'endereco', 'busca']);
    expect(pedidos[1]!.texto).toBe('Museu Inventado, 1000-001 Lisboa');
    expect(await um(c.leitor, c.viagem, doLugar)).toMatchObject({ pontoAproximado: PONTO, tipoLugar: 'museu' });
    expect(await um(c.leitor, c.viagem, daReserva, 'reservas')).toMatchObject({ pontoAproximado: PONTO });
  });

  it('C28b: endereço recusado e nome que não serve: nao_achou, e não busca de novo', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(comNumero('Museu Inventado')));
    const pedidos = geoapify(nada);
    await ler(c.leitor, c.viagem);
    expect(await colunas('lugar', id)).toMatchObject({ osm_estado: 'nao_achou', osm_lat: null });
    await liberar();
    await ler(c.leitor, c.viagem);
    expect(pedidos.map((p) => p.qual)).toEqual(['endereco', 'busca']);
  });

  const falhas: [string, () => unknown][] = [
    ...[401, 429, 500].map((s): [string, () => unknown] => [
      `status ${s}`,
      () => Response.json(predio(), { status: s }),
    ]),
    ['resposta ilegível', () => new Response('<html>')],
    [
      'erro de rede',
      () => {
        throw new TypeError('Network connection lost.');
      },
    ],
  ];
  it.each(falhas)(
    'C28b: o pedido do endereço falha (%s): pendente, com uma tentativa, sem buscar pelo nome, e a vez termina ali',
    async (_, falhar) => {
      for (const tabela of ['lugar', 'reserva'] as const) {
        const c = await cena();
        const criar = (nome: string) =>
          tabela === 'lugar' ? lugar(c, compartilhar(comNumero(nome))) : reserva(c, comNumero(nome));
        const ids = [await criar('Museu Inventado'), await criar('Museu Novo')];
        const pedidos = geoapify((p, sinal) => (p.qual === 'endereco' ? falhar() : achar(p, sinal)));
        await ler(c.leitor, c.viagem, tabela === 'lugar' ? 'lugares' : 'reservas');
        expect(
          pedidos.map((p) => p.qual),
          tabela,
        ).toEqual(['endereco']);
        const linhas = await Promise.all(ids.map((id) => colunas(tabela, id)));
        linhas.sort((a, b) => a.osm_tentativas - b.osm_tentativas);
        expect(linhas, tabela).toEqual([
          VAZIAS,
          { ...VAZIAS, osm_em: expect.any(Number) as number, osm_tentativas: 1 },
        ]);
        await liberar();
        vi.restoreAllMocks();
      }
    },
  );

  it('C28b: endereço recusado e a busca pelo nome falha: uma tentativa só, e nada gravado', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(comNumero('Museu Inventado')));
    const pedidos = geoapify((p) => (p.qual === 'endereco' ? { results: [] } : new Response(null, { status: 503 })));
    await ler(c.leitor, c.viagem);
    expect(pedidos.map((p) => p.qual)).toEqual(['endereco', 'busca']);
    expect(await colunas('lugar', id)).toEqual({ ...VAZIAS, osm_em: expect.any(Number) as number, osm_tentativas: 1 });
  });

  it.each([
    ['sem número', texto('Museu Inventado')],
    ['número só no CEP repetido', 'Museu Inventado, Praça Fictícia 1000-001, 1000-001 Lisboa, Portugal'],
    ['sem CEP', 'Museu Inventado, Rua Fictícia 10, Lisboa, Portugal'],
    ['só o nome', 'Museu Inventado'],
  ])('C28b: %s: nenhum pedido de endereço, no lugar e na reserva', async (_, t) => {
    const c = await cena();
    const doLugar = await lugar(c, compartilhar(t));
    const daReserva = await reserva(c, t);
    const pedidos = geoapify();
    await ler(c.leitor, c.viagem);
    expect(pedidos.map((p) => p.qual)).toEqual(['busca', 'vizinhos', 'busca']);
    expect(await um(c.leitor, c.viagem, doLugar)).toMatchObject({ pontoAproximado: PONTO });
    expect(await um(c.leitor, c.viagem, daReserva, 'reservas')).toMatchObject({ pontoAproximado: PONTO });
  });

  it('C28b: com pino, nenhum pedido de endereço, mesmo com número e CEP no texto', async () => {
    const c = await cena();
    await lugar(c, barra(comNumero('Museu Inventado')));
    const pedidos = geoapify();
    await ler(c.leitor, c.viagem);
    expect(pedidos.map((p) => p.qual)).toEqual(['vizinhos']);
  });
});

describe('C25: a resposta não espera a busca', () => {
  it('C25: com o serviço sem responder, listar e salvar terminam antes de ele responder, com a mesma resposta', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    await reserva(c, texto('Pousada Inventada'));
    // O mesmo leitor, com a busca desligada.
    c.leitor.enviar = viaApp(env);
    const semBusca = {
      lugares: await ler(c.leitor, c.viagem),
      reservas: await ler(c.leitor, c.viagem, 'reservas'),
    };

    for (const rota of ['lugares', 'reservas'] as const) {
      await liberar();
      let soltar!: () => void;
      const preso = new Promise<void>((ok) => (soltar = ok));
      let chegou!: () => void;
      const comecou = new Promise<void>((ok) => (chegou = ok));
      const pedidos = geoapify(async (_, sinal) => {
        chegou();
        await Promise.race([preso, demorar(30_000, sinal)]);
        return new Response(null, { status: 503 });
      });
      const ctx = createExecutionContext();
      c.leitor.enviar = async (endereco, init) => app.fetch(new Request(endereco, init), COM_CHAVE as never, ctx);
      // Se a resposta esperasse a busca, este await só terminaria no limite de 5 s do pedido, com `fim` preenchido.
      const resposta = await ler(c.leitor, c.viagem, rota);
      expect(resposta, rota).toEqual(semBusca[rota]);
      expect(
        pedidos.filter((p) => p.fim !== null),
        `${rota}: respondeu antes do serviço`,
      ).toEqual([]);
      await comecou;
      // Com a busca presa no meio, adicionar também termina.
      const novo = await lugar(c, barra('Museu Novo'));
      exigir(await c.criador.pedir('DELETE', `${V(c.viagem)}/lugares/${novo}`), 204);
      expect(
        pedidos.map((p) => p.fim),
        `${rota}: a busca ainda estava presa`,
      ).toEqual([null]);
      soltar();
      await waitOnExecutionContext(ctx);
      expect(pedidos).toHaveLength(1);
      await env.DB.prepare('UPDATE lugar SET osm_em = NULL, osm_tentativas = 0 WHERE id = ?').bind(id).run();
      vi.restoreAllMocks();
    }
  });

  it('C25: serviço fora do ar: listar e salvar respondem como sempre', async () => {
    const c = await cena();
    geoapify(() => {
      throw new TypeError('Network connection lost.');
    });
    c.criador.enviar = viaApp(COM_CHAVE);
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    expect(await um(c.leitor, c.viagem, id)).toMatchObject({
      nome: 'Nome dado',
      pontoAproximado: null,
      tipoLugar: null,
    });
    await ler(c.leitor, c.viagem, 'reservas');
  });
});

describe('C26: fila única', () => {
  /** Nunca dois ao mesmo tempo, e 0,5 s entre os começos (folga de 5 ms do relógio). */
  const conferirFila = (pedidos: Pedido[]) => {
    for (const [i, p] of pedidos.entries()) {
      expect(p.fim, `pedido ${i} sem fim`).not.toBeNull();
      const antes = pedidos[i - 1];
      if (!antes) continue;
      expect(p.inicio, `pedido ${i} começou com o ${i - 1} aberto`).toBeGreaterThanOrEqual(antes.fim!);
      expect(p.inicio - antes.inicio, `intervalo antes do pedido ${i}`).toBeGreaterThanOrEqual(495);
    }
  };

  it('C26: leituras ao mesmo tempo, em duas viagens, e outras logo em seguida: um pedido por vez, nenhum item repetido', async () => {
    const c = await cena();
    const outra = await c.criador.criarViagem('Outra');
    for (const i of [0, 1]) await lugar(c, compartilhar(texto(`Museu ${i}`)));
    for (const i of [2, 3]) await lugar(c, compartilhar(texto(`Museu ${i}`)), 'Nome', outra);
    const criador = c.criador;
    criador.enviar = viaApp(COM_CHAVE);
    const pedidos = geoapify(async (p, sinal) => {
      await demorar(120, sinal);
      return achar(p, sinal);
    });
    const rodada = () =>
      Promise.all([
        ler(criador, c.viagem),
        ler(c.leitor, c.viagem),
        ler(criador, outra),
        ler(c.leitor, c.viagem, 'reservas'),
        ler(criador, outra, 'reservas'),
        ler(criador, outra),
      ]);
    await rodada();
    const primeira = pedidos.length;
    expect(primeira, 'uma vez só: os 2 lugares de uma das viagens').toBe(4);
    // Sem esperar os 25 s: se a fila já soltou, o intervalo continua valendo entre uma vez e a outra.
    await rodada();
    await liberar();
    await new Promise((ok) => setTimeout(ok, 500));
    await rodada();
    await liberar();
    await new Promise((ok) => setTimeout(ok, 500));
    await rodada();
    conferirFila(pedidos);
    const buscas = pedidos.filter((p) => p.qual === 'busca').map((p) => p.texto.split(',')[0]);
    expect(buscas.sort()).toEqual(['Museu 0', 'Museu 1', 'Museu 2', 'Museu 3']);
    expect(pedidos).toHaveLength(8);
  });

  it('C26 e C28b: os três pedidos de um lugar (endereço recusado, nome, vizinhos), um por vez, com 0,5 s entre eles', async () => {
    const c = await cena();
    for (const i of [0, 1]) await lugar(c, compartilhar(comNumero(`Museu ${i}`)));
    const pedidos = geoapify((p) => (p.qual === 'endereco' ? { results: [] } : achar(p, null)));
    await Promise.all([ler(c.leitor, c.viagem), ler(c.leitor, c.viagem, 'reservas')]);
    expect(pedidos.map((p) => p.qual)).toEqual(['endereco', 'busca', 'vizinhos', 'endereco', 'busca', 'vizinhos']);
    conferirFila(pedidos);
  });

  it('C26: a trava está no banco: com a vez de outro em curso, ninguém busca; vencida, busca e empurra 25 s', async () => {
    const c = await cena();
    await lugar(c, compartilhar(texto('Museu Inventado')));
    const pedidos = geoapify();
    const ate = Date.now() + 15_000;
    await env.DB.prepare('UPDATE busca_osm SET ate = ?').bind(ate).run();
    await ler(c.leitor, c.viagem);
    expect(pedidos).toEqual([]);
    expect(await fila()).toEqual([{ id: 1, ate }]);
    await env.DB.prepare('UPDATE busca_osm SET ate = ?')
      .bind(Date.now() - 1)
      .run();
    let durante = 0;
    vi.restoreAllMocks();
    const agora = Date.now();
    geoapify(async (p) => {
      durante ||= Number((await fila())[0]!.ate);
      return achar(p, null);
    });
    await ler(c.leitor, c.viagem);
    expect(durante - agora).toBeGreaterThan(24_000);
    expect(durante - agora).toBeLessThan(27_000);
  });

  it('Restrições: leitura sem nada pendente não escreve nada', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    const pedidos = geoapify();
    await ler(c.leitor, c.viagem);
    await liberar();
    const antes = [await fila(), await colunas('lugar', id)];
    for (const rota of ['lugares', 'reservas'] as const) await ler(c.leitor, c.viagem, rota);
    expect([await fila(), await colunas('lugar', id)]).toEqual(antes);
    expect(pedidos).toHaveLength(2);
  });

  it('Interface e borda (muitos lugares): nenhum item novo depois de 8 s; o resto fica para a leitura seguinte, sem gastar tentativa', async () => {
    const c = await cena();
    const ids = [];
    for (let i = 0; i < 6; i++) ids.push(await lugar(c, compartilhar(texto(`Museu ${i}`))));
    const pedidos = geoapify(async (p, sinal) => {
      await demorar(1_700, sinal);
      return achar(p, sinal);
    });
    await ler(c.leitor, c.viagem);
    conferirFila(pedidos);
    const buscas = pedidos.filter((p) => p.qual === 'busca');
    for (const p of buscas) expect(p.inicio - pedidos[0]!.inicio).toBeLessThanOrEqual(8_100);
    expect(buscas.length).toBe(3);
    const linhas = await Promise.all(ids.map((id) => colunas('lugar', id)));
    expect(linhas.filter((l) => l.osm_estado === 'achou')).toHaveLength(3);
    expect(linhas.filter((l) => l.osm_estado === null).map((l) => l.osm_tentativas)).toEqual([0, 0, 0]);
  });

  it('C24/Interface: sem resposta em 5 s, desiste do pedido e conta uma tentativa', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    const pedidos = geoapify(async (p, sinal) => {
      await demorar(12_000, sinal);
      return achar(p, sinal);
    });
    await ler(c.leitor, c.viagem);
    expect(pedidos).toHaveLength(1);
    const ms = pedidos[0]!.fim! - pedidos[0]!.inicio;
    expect(ms).toBeGreaterThan(4_500);
    expect(ms).toBeLessThan(7_000);
    expect(await colunas('lugar', id)).toMatchObject({ osm_estado: null, osm_tentativas: 1 });
  });
});

describe('C27: a reserva muda de link', () => {
  /** Uma reserva com o ponto já achado. */
  async function comPonto() {
    const c = await cena();
    const link = compartilhar(texto('Pousada Inventada'));
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', titulo: 'Pousada', mapsLink: link });
    const pedidos = geoapify();
    await ler(c.leitor, c.viagem, 'reservas');
    expect(await colunas('reserva', id)).toMatchObject({ osm_estado: 'achou', osm_lat: PONTO.lat });
    await liberar();
    return { c, id, link, pedidos };
  }

  it('C27: outro link apaga o ponto antigo e busca o novo', async () => {
    const { c, id, pedidos } = await comPonto();
    exigir(await editarReserva(c.autor, c.viagem, id, { mapsLink: compartilhar(texto('Museu Novo')) }), 200);
    expect(await colunas('reserva', id)).toEqual(VAZIAS);
    expect(await um(c.leitor, c.viagem, id, 'reservas')).toMatchObject({ pontoAproximado: null });
    expect(pedidos.map((p) => p.texto.split(',')[0])).toEqual(['Pousada Inventada', 'Museu Novo']);
    expect(await um(c.leitor, c.viagem, id, 'reservas')).toMatchObject({ pontoAproximado: PONTO });
  });

  it('C27: mudar só o título, ou salvar o mesmo link, não apaga nem busca de novo', async () => {
    const { c, id, link, pedidos } = await comPonto();
    const antes = await colunas('reserva', id);
    for (const corpo of [{ titulo: 'Outro título' }, { mapsLink: link }, { titulo: 'Mais um', mapsLink: link }]) {
      exigir(await editarReserva(c.autor, c.viagem, id, corpo), 200);
      expect(await colunas('reserva', id), JSON.stringify(corpo)).toEqual(antes);
      await ler(c.leitor, c.viagem, 'reservas');
    }
    expect(pedidos).toHaveLength(1);
  });

  it('C27: passar a um tipo sem link apaga o ponto', async () => {
    const { c, id } = await comPonto();
    exigir(await editarReserva(c.autor, c.viagem, id, { tipo: 'trem' }), 200);
    expect(await colunas('reserva', id)).toEqual(VAZIAS);
    expect(await um(c.leitor, c.viagem, id, 'reservas')).toMatchObject({ pontoAproximado: null, ponto: null });
  });

  it('C27: a troca durante a busca: o resultado do link antigo não é gravado, e o novo é buscado depois', async () => {
    const c = await cena();
    const id = await reserva(c, texto('Pousada Inventada'));
    let trocou = false;
    const pedidos = geoapify(async (p) => {
      if (!trocou) {
        trocou = true;
        exigir(await editarReserva(c.autor, c.viagem, id, { mapsLink: compartilhar(texto('Museu Novo')) }), 200);
      }
      return achar(p, null);
    });
    await ler(c.leitor, c.viagem, 'reservas');
    expect(trocou).toBe(true);
    // Só o antigo foi buscado até aqui: se há ponto gravado, é o dele.
    expect(pedidos.map((p) => p.texto.split(',')[0])).toEqual(['Pousada Inventada']);
    expect(await colunas('reserva', id)).toEqual(VAZIAS);
    await liberar();
    await ler(c.leitor, c.viagem, 'reservas');
    expect(pedidos.map((p) => p.texto.split(',')[0])).toEqual(['Pousada Inventada', 'Museu Novo']);
    expect(await colunas('reserva', id)).toMatchObject({ osm_estado: 'achou', osm_lat: PONTO.lat });
  });

  it('Borda: lugar excluído durante a busca: nada é gravado, e a leitura seguinte funciona', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    const pedidos = geoapify(async (p) => {
      if (p.qual === 'busca') exigir(await c.criador.pedir('DELETE', `${V(c.viagem)}/lugares/${id}`), 204);
      return achar(p, null);
    });
    await ler(c.leitor, c.viagem);
    expect(pedidos.length).toBeGreaterThan(0);
    expect(await colunas('lugar', id)).toBeNull();
    expect(await ler(c.leitor, c.viagem)).toEqual([]);
  });
});

describe('C31: só quem é membro dispara a busca', () => {
  it('C31: estranho, ex-membro e sem sessão: recusados como hoje, sem pedido, sem pegar a fila e sem gastar tentativa', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    const daReserva = await reserva(c, texto('Pousada Inventada'));
    await tirar(c);
    const pedidos = geoapify();
    const antes = await fila();
    for (const rota of ['lugares', 'reservas'] as const) {
      for (const p of [c.estranho, c.ex]) {
        p.enviar = viaApp(COM_CHAVE);
        exigir(await p.pedir('GET', `${V(c.viagem)}/${rota}`), 404, 'nao_encontrado', rota);
      }
      c.sem.enviar = viaApp(COM_CHAVE);
      exigir(await c.sem.pedir('GET', `${V(c.viagem)}/${rota}`), 401, 'sem_sessao', rota);
    }
    // `viaApp` esperou o waitUntil de cada pedido: uma busca disparada já teria aparecido aqui.
    expect(pedidos).toEqual([]);
    expect(await fila()).toEqual(antes);
    expect(await colunas('lugar', id)).toEqual(VAZIAS);
    expect(await colunas('reserva', daReserva)).toEqual(VAZIAS);
    // Controle: o mesmo pedido, de um membro, dispara.
    await ler(c.leitor, c.viagem);
    expect(pedidos.length).toBeGreaterThan(0);
  });
});

describe('API: campos novos e a chave', () => {
  it('Interface: pontoAproximado, tipoLugar e colunas osm_* no corpo → 400 corpo_invalido, em lugares e reservas', async () => {
    const c = await cena();
    const l = await lugar(c, barra('Museu Inventado'));
    const r = await reserva(c, texto('Pousada Inventada'));
    for (const extra of [
      { pontoAproximado: PONTO },
      { pontoAproximado: null },
      { tipoLugar: 'museu' },
      { osm_tipo: 'museu' },
    ]) {
      const rotulo = JSON.stringify(extra);
      const novo = { mapsLink: barra('Museu Novo'), nome: 'X', ...extra };
      exigir(await c.criador.pedir('POST', `${V(c.viagem)}/lugares`, novo), 400, 'corpo_invalido', rotulo);
      const mudar = { nome: 'X', ...extra };
      exigir(await c.criador.pedir('PATCH', `${V(c.viagem)}/lugares/${l}`, mudar), 400, 'corpo_invalido', rotulo);
      const nova = { tipo: 'outro', titulo: 'X', inicio: { local: '2027-01-12', fuso: 'Europe/London' }, ...extra };
      exigir(await c.autor.pedir('POST', `${V(c.viagem)}/reservas`, nova), 400, 'corpo_invalido', rotulo);
      exigir(await editarReserva(c.autor, c.viagem, r, { titulo: 'X', ...extra }), 400, 'corpo_invalido', rotulo);
    }
    // Controle: sem o campo novo, o mesmo corpo de cada um é aceito.
    exigir(await c.criador.pedir('PATCH', `${V(c.viagem)}/lugares/${l}`, { nome: 'X' }), 200);
    exigir(await editarReserva(c.autor, c.viagem, r, { titulo: 'X' }), 200);
    await lugar(c, barra('Museu Novo'));
  });

  it.each([
    ['busca pelo nome', texto],
    ['busca pelo endereço', comNumero],
  ])(
    'C32: a chave e o endereço do pedido não aparecem em log nem em resposta, com sucesso ou com qualquer falha: %s',
    async (_, montar) => {
      const c = await cena();
      const id = await lugar(c, compartilhar(montar('Museu Inventado')));
      const registro: string[] = [];
      const emTexto = (x: unknown): string =>
        x instanceof Error
          ? `${x.name} ${x.message} ${x.stack} ${emTexto(x.cause)}`
          : typeof x === 'object' && x !== null
            ? JSON.stringify(x)
            : String(x);
      const casos: [string, Responder][] = [
        [
          'erro de rede com o endereço na mensagem',
          (p) => {
            throw new TypeError(`fetch failed: ${p.url.href}`, { cause: new Error(p.url.href) });
          },
        ],
        ['401 com a chave no corpo', () => Response.json({ message: `Invalid apiKey ${CHAVE}` }, { status: 401 })],
        ['ilegível', () => new Response(`<html>${CHAVE}`)],
        ['sucesso', achar],
      ];
      for (const [nome, responder] of casos) {
        const pedidos = geoapify(responder);
        for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
          vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void registro.push(a.map(emTexto).join(' ')));
        await liberar();
        await env.DB.prepare('UPDATE lugar SET osm_em = NULL, osm_tentativas = 0 WHERE id = ?').bind(id).run();
        const respostas = [];
        for (const rota of ['lugares', 'reservas'])
          respostas.push(await c.leitor.pedir('GET', `${V(c.viagem)}/${rota}`));
        vi.restoreAllMocks();
        expect(pedidos.length, nome).toBeGreaterThan(0);
        for (const p of pedidos) expect(p.url.href, 'a chave foi usada').toContain(CHAVE);
        for (const r of respostas) {
          const tudo = r.texto + JSON.stringify([...r.cabecalhos]);
          expect(tudo, nome).not.toContain(CHAVE);
          expect(tudo, nome).not.toContain('geoapify');
        }
        expect(
          registro.filter((l) => l.includes(CHAVE) || l.includes('geoapify.falso')),
          nome,
        ).toEqual([]);
      }
    },
  );
});
