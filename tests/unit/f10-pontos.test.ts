import { applyD1Migrations, createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../../src/worker/index';
import { buscarPontos } from '../../src/worker/pontos';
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

// F10, PR 3, pela API: a busca do ponto e do tipo depois da leitura (C21 a C27, C31 a C34, C37, C38 e os casos de borda) e os campos
// novos das respostas. Funções puras (C28): tests/scripts/f10-ponto-osm.test.ts; tela: tests/e2e/f10-tipo*.spec.ts.
// A Geoapify falsa é um espião no fetch do isolado (o Worker roda no mesmo): anota o começo e o fim de cada pedido e
// recusa qualquer outro endereço. A chave falsa vai no `env` do pedido. Lugares e coordenadas inventados ou aproximados.

vi.setConfig({ testTimeout: 60_000 });

const CHAVE = 'chave-falsa-geoapify-vitest';
const FALSO = 'http://geoapify.falso.test';
const COM_CHAVE = { ...env, GEOAPIFY_KEY: CHAVE } as unknown as Env;
const HORA = 3_600_000;

beforeEach(async () => {
  falso = null;
  await liberar();
});
afterEach(() => void vi.restoreAllMocks());

// ---------- Relógio ----------
/** F12 (P287): a hora do relógio falso; null: o relógio de verdade. Só `cenaRapida` liga o falso. */
let falso: number | null = null;
const agora = () => falso ?? Date.now();
const esperar = async (ms: number) => {
  if (falso === null) await new Promise<void>((ok) => setTimeout(ok, ms));
  else falso += ms;
};
const RELOGIO = { agora, esperar, sql: () => String(agora()) };
/**
 * Quem lê com a busca ligada. Com o relógio falso, a mesma leitura pela API (com a busca desligada) e, logo depois, a
 * busca que ela dispararia, com o relógio injetado: o 0,5 s entre os pedidos não gasta tempo. A ligação entre a leitura e
 * a busca, com o relógio de verdade, está em C21 a C25, C31, C32 e em um teste de C26 e um de C37.
 */
const viaBusca = (): Pessoa['enviar'] =>
  falso === null
    ? viaApp(COM_CHAVE)
    : async (endereco, init) => {
        const r = await viaApp(env)(endereco, init);
        const viagem = /\/api\/viagens\/([^/]+)\/(?:lugares|reservas)$/.exec(new URL(endereco).pathname)?.[1];
        if (viagem && r.status === 200 && (init?.method ?? 'GET') === 'GET')
          await buscarPontos(COM_CHAVE as never, viagem, RELOGIO);
        return r;
      };

// ---------- Geoapify falsa ----------
interface Pedido {
  /**
   * Etapa do ponto: `endereco` (P277, com `limit=1`) e `busca` (pelo nome). Etapa do tipo (P282): `raio` (o nome em volta do
   * ponto, com `filter`), `ficha` (`/v2/place-details`) e `vizinhos`, a reserva.
   */
  qual: 'endereco' | 'busca' | 'raio' | 'ficha' | 'vizinhos';
  url: URL;
  /** O `text`; na ficha, o `id`. */
  texto: string;
  cabecalhos: Headers;
  /** Quantos pedidos estavam abertos quando este começou. */
  abertos: number;
  inicio: number;
  fim: number | null;
}
function qualDe({ pathname, searchParams }: URL): Pedido['qual'] {
  if (pathname === '/v2/places') return 'vizinhos';
  if (pathname === '/v2/place-details') return 'ficha';
  if (pathname !== '/v1/geocode/search') throw new Error(`caminho desconhecido: ${pathname}`);
  if (searchParams.has('filter')) return 'raio';
  return searchParams.get('limit') === '1' ? 'endereco' : 'busca';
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
      qual: qualDe(url),
      url,
      texto: url.searchParams.get('text') ?? url.searchParams.get('id') ?? '',
      cabecalhos: new Headers(init?.headers ?? req?.headers),
      abertos: pedidos.filter((x) => x.fim === null).length,
      inicio: agora(),
      fim: null,
    };
    pedidos.push(p);
    try {
      const r = await responder(p, init?.signal ?? req?.signal ?? null);
      return r instanceof Response ? r : Response.json(r);
    } finally {
      p.fim = agora();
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
      place_id: `id-de-${nome}`,
      ...extra,
    },
  ],
});
const vizinhos = (...marcas: Record<string, unknown>[]) => ({
  features: marcas.map((raw, i) => ({
    properties: { datasource: { raw: { osm_id: 123 + i, osm_type: 'w', ...raw } } },
  })),
});
const ficha = (raw: Record<string, unknown>) => vizinhos({ osm_id: 700, osm_type: 'r', ...raw });
const nada = (p: Pedido) => (p.qual === 'vizinhos' || p.qual === 'ficha' ? { features: [] } : { results: [] });
/** Acha qualquer nome pedido, com a ficha de um museu, e nenhum vizinho; pelo endereço, nada. */
const achar: Responder = (p) =>
  p.qual === 'busca' || p.qual === 'raio'
    ? resultado(p.texto.split(',')[0]!)
    : p.qual === 'ficha'
      ? ficha({ name: p.texto.replace('id-de-', ''), tourism: 'museum', wikidata: 'Q123' })
      : nada(p);
/** Como `achar`, com outra resposta para alguns pedidos. */
const acharMenos =
  (outras: Partial<Record<Pedido['qual'], Responder>>): Responder =>
  (p, sinal) =>
    (outras[p.qual] ?? achar)(p, sinal);
const status = (codigo: number) => () => new Response(null, { status: codigo });
const quais = (pedidos: Pedido[]) => pedidos.map((p) => p.qual);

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
    .bind(agora() - ms, id)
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
  c.outro.enviar = viaBusca();
  return { ...c, leitor: c.outro };
}
/** A mesma cena, com o relógio falso. */
const cenaRapida = () => {
  falso ??= Date.now();
  return cena();
};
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
/** Mais uma leitura, com a fila já solta: cada leitura faz uma etapa de um item (C34). */
async function lerDeNovo(p: Pessoa, viagem: string, rota: 'lugares' | 'reservas' = 'lugares'): Promise<Item[]> {
  await liberar();
  return ler(p, viagem, rota);
}
/** Lê até uma leitura não buscar mais nada; devolve os pedidos de cada leitura que buscou. */
async function lerTudo(p: Pessoa, viagem: string, pedidos: Pedido[], rota: 'lugares' | 'reservas' = 'lugares') {
  const vezes: Pedido['qual'][][] = [];
  for (let i = 0; i < 20; i++) {
    const antes = pedidos.length;
    await lerDeNovo(p, viagem, rota);
    if (pedidos.length === antes) return vezes;
    vezes.push(quais(pedidos.slice(antes)));
  }
  throw new Error('20 leituras e ainda há pendente');
}
/** O ponto está gravado, e a etapa do tipo ainda não começou. */
const COM_PONTO = (p = PONTO) => ({ osm_lat: p.lat, osm_lng: p.lng });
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
  it('C21: sem pino: a leitura seguinte à primeira busca traz pontoAproximado; a seguinte à segunda, tipoLugar; ponto continua null e lugarMaps não muda', async () => {
    const c = await cena();
    const t = texto('Museu Inventado');
    const id = await lugar(c, compartilhar(t), 'Passeio de domingo');
    const pedidos = geoapify();
    const antes = await um(c.leitor, c.viagem, id);
    expect(antes).toMatchObject({ ponto: null, lugarMaps: t, pontoAproximado: null, tipoLugar: null });
    expect(quais(pedidos)).toEqual(['busca']);
    // Fim da etapa do ponto: pendente, sem tentativa nem hora, para a do tipo não esperar 1 hora.
    expect(await colunas('lugar', id)).toEqual({ ...VAZIAS, ...COM_PONTO() });
    await liberar();
    const comPonto = await um(c.leitor, c.viagem, id);
    expect(comPonto).toEqual({ ...antes, pontoAproximado: PONTO });
    await liberar();
    expect(await um(c.leitor, c.viagem, id)).toEqual({ ...antes, pontoAproximado: PONTO, tipoLugar: 'museu' });
    expect(await colunas('lugar', id)).toMatchObject({
      ...COM_PONTO(),
      osm_estado: 'achou',
      osm_ref: 'R700',
      osm_wikidata: 'Q123',
    });

    // Os três pedidos, como a Interface manda, sem nada da pessoa.
    expect(quais(pedidos)).toEqual(['busca', 'raio', 'ficha']);
    const [busca, raio, daFicha] = pedidos as [Pedido, Pedido, Pedido];
    expect(Object.fromEntries(busca.url.searchParams)).toMatchObject({
      text: 'Museu Inventado, 1000-001 Lisboa',
      lang: 'pt',
      limit: '5',
      apiKey: CHAVE,
    });
    expect(Object.fromEntries(raio.url.searchParams)).toMatchObject({
      text: 'Museu Inventado',
      filter: `circle:${PONTO.lng},${PONTO.lat},150`,
      lang: 'pt',
      limit: '5',
      format: 'json',
      apiKey: CHAVE,
    });
    expect(Object.fromEntries(daFicha.url.searchParams)).toMatchObject({
      id: 'id-de-Museu Inventado',
      features: 'details',
      lang: 'pt',
      apiKey: CHAVE,
    });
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
    const banco = { name: 'Museu Inventado', amenity: 'bank' };
    const pedidos = geoapify(acharMenos({ ficha: () => ficha(banco), vizinhos: () => vizinhos(banco) }));
    expect(await lerTudo(c.leitor, c.viagem, pedidos)).toEqual([['busca'], ['raio', 'ficha', 'vizinhos']]);
    expect(await um(c.leitor, c.viagem, id)).toMatchObject({ pontoAproximado: PONTO, tipoLugar: null });
    expect((await colunas('lugar', id)).osm_estado).toBe('achou');
  });

  it('Interface: a resposta em features também serve', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    const emFeatures: Responder = (p) => ({
      features: resultado(p.texto.split(',')[0]!).results.map((properties) => ({ properties })),
    });
    const pedidos = geoapify(acharMenos({ busca: emFeatures, raio: emFeatures }));
    await lerTudo(c.leitor, c.viagem, pedidos);
    expect(await um(c.leitor, c.viagem, id)).toMatchObject({ pontoAproximado: PONTO, tipoLugar: 'museu' });
  });

  it('C22: com pino: só a etapa do tipo, em volta do pino e com o nome do link, não o renomeado; ganha só o tipo', async () => {
    const c = await cena();
    const id = await lugar(c, barra('Museu Inventado'), 'Café Exemplo');
    const pedidos = geoapify();
    const antes = await um(c.leitor, c.viagem, id);
    const depois = await um(c.leitor, c.viagem, id);
    expect(antes.ponto).toEqual({ lat: 12.3456, lng: -45.6789 });
    expect(depois).toEqual({ ...antes, pontoAproximado: null, tipoLugar: 'museu' });
    expect(quais(pedidos)).toEqual(['raio', 'ficha']);
    expect(pedidos[0]!.texto).toBe('Museu Inventado');
    expect(pedidos[0]!.url.searchParams.get('filter')).toBe('circle:-45.6789,12.3456,150');
    expect(await colunas('lugar', id)).toMatchObject({ osm_estado: 'achou', osm_ref: 'R700', osm_lat: null });
  });

  it('C22: com pino e sem tipo: nao_achou; pino solto: nao_achou sem pedido; nenhum dos dois volta a ser buscado', async () => {
    const c = await cena();
    const comPino = await lugar(c, barra('Museu Inventado'));
    const solto = await lugar(c, 'https://maps.google.com/?q=12.3456,-45.6789', 'Museu Inventado');
    const pedidos = geoapify(nada);
    for (let i = 0; i < 4; i++) await lerDeNovo(c.leitor, c.viagem);
    // Só o do pino com nome, uma vez.
    expect(quais(pedidos)).toEqual(['raio', 'vizinhos']);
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
    // A etapa do tipo é só para lugar.
    expect(await lerTudo(c.leitor, c.viagem, pedidos, 'reservas')).toEqual([]);
    expect(quais(pedidos)).toEqual(['busca']);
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
    expect(await lerTudo(c.leitor, c.viagem, pedidos, 'reservas')).toEqual([
      ['busca'],
      ['raio', 'ficha'],
      ['busca'],
      ['raio', 'ficha'],
      ['busca'],
    ]);
    const nomes = pedidos.filter((p) => p.qual === 'busca').map((p) => p.texto.split(',')[0]);
    expect(nomes).toEqual([...ordem, 'Pousada Inventada']);
  });
});

describe('C24: não achou, falhou ou está desligada', () => {
  it('C24: o serviço responde e nada serve: nao_achou, sem a etapa do tipo, e nenhuma leitura busca de novo', async () => {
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
    const pedidos = geoapify();
    expect(await lerTudo(c.leitor, c.viagem, pedidos)).toEqual([['busca'], ['raio', 'ficha']]);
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
    expect(quais(pedidos)).toEqual(['busca']);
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
    const c = await cenaRapida();
    const id = await lugar(c, compartilhar(comNumero('Museu Inventado')), 'Passeio de domingo');
    const pedidos = geoapify(
      acharMenos({
        endereco: () => predio(),
        // No raio, a loja ao lado vem antes do museu.
        raio: () => ({ results: [...resultado('Loja Vizinha').results, ...resultado('Museu Inventado').results] }),
      }),
    );
    const antes = await um(c.leitor, c.viagem, id);
    expect(antes.ponto).toBeNull();
    expect(await colunas('lugar', id)).toEqual({ ...VAZIAS, ...COM_PONTO(PREDIO) });
    expect(await lerTudo(c.leitor, c.viagem, pedidos), 'e não busca de novo').toEqual([['raio', 'ficha']]);
    expect(await um(c.leitor, c.viagem, id)).toEqual({ ...antes, pontoAproximado: PREDIO, tipoLugar: 'museu' });
    expect(await colunas('lugar', id)).toMatchObject({ osm_estado: 'achou', osm_ref: 'R700' });

    expect(quais(pedidos)).toEqual(['endereco', 'raio', 'ficha']);
    const [endereco, raio, daFicha] = pedidos as [Pedido, Pedido, Pedido];
    expect(Object.fromEntries(endereco.url.searchParams)).toMatchObject({
      text: 'Rua Fictícia 10, 1000-001 Lisboa, Portugal',
      lang: 'pt',
      limit: '1',
      format: 'json',
      apiKey: CHAVE,
    });
    expect(raio.texto).toBe('Museu Inventado');
    expect(raio.url.searchParams.get('filter')).toBe(`circle:${PREDIO.lng},${PREDIO.lat},150`);
    expect(daFicha.texto).toBe('id-de-Museu Inventado');
  });

  it('C28b: reserva: endereço aceito dá o ponto num pedido só, e a versao não muda', async () => {
    const c = await cenaRapida();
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
    ['F12, C16: outra rua, com o mesmo CEP e número', predio({ street: 'Rua Trocada' })],
  ])('C28b: endereço recusado (%s): busca pelo nome, no lugar e na reserva', async (_, resposta) => {
    const c = await cenaRapida();
    const doLugar = await lugar(c, compartilhar(comNumero('Museu Inventado')));
    const daReserva = await reserva(c, comNumero('Pousada Inventada'));
    const pedidos = geoapify(comPredio(resposta));
    expect(await lerTudo(c.leitor, c.viagem, pedidos)).toEqual([
      ['endereco', 'busca'],
      ['raio', 'ficha'],
      ['endereco', 'busca'],
    ]);
    expect(pedidos[1]!.texto).toBe('Museu Inventado, 1000-001 Lisboa');
    expect(await um(c.leitor, c.viagem, doLugar)).toMatchObject({ pontoAproximado: PONTO, tipoLugar: 'museu' });
    expect(await um(c.leitor, c.viagem, daReserva, 'reservas')).toMatchObject({ pontoAproximado: PONTO });
  });

  it('C28b: endereço recusado e nome que não serve: nao_achou, e não busca de novo', async () => {
    const c = await cenaRapida();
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
        const c = await cenaRapida();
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
    const c = await cenaRapida();
    const id = await lugar(c, compartilhar(comNumero('Museu Inventado')));
    const pedidos = geoapify((p) => (p.qual === 'endereco' ? { results: [] } : new Response(null, { status: 503 })));
    await ler(c.leitor, c.viagem);
    expect(pedidos.map((p) => p.qual)).toEqual(['endereco', 'busca']);
    expect(await colunas('lugar', id)).toEqual({ ...VAZIAS, osm_em: expect.any(Number) as number, osm_tentativas: 1 });
  });

  it.each([
    ['sem número', texto('Museu Inventado')],
    ['sem CEP', 'Museu Inventado, Rua Fictícia 10, Lisboa, Portugal'],
    ['só o nome', 'Museu Inventado'],
  ])('C28b: %s: nenhum pedido de endereço, no lugar e na reserva', async (_, t) => {
    const c = await cenaRapida();
    const doLugar = await lugar(c, compartilhar(t));
    const daReserva = await reserva(c, t);
    const pedidos = geoapify();
    expect(await lerTudo(c.leitor, c.viagem, pedidos)).toEqual([['busca'], ['raio', 'ficha'], ['busca']]);
    expect(await um(c.leitor, c.viagem, doLugar)).toMatchObject({ pontoAproximado: PONTO });
    expect(await um(c.leitor, c.viagem, daReserva, 'reservas')).toMatchObject({ pontoAproximado: PONTO });
  });

  it('C16 (P291): CEP escrito também na rua conta como número: o endereço é pedido antes do nome, no lugar e na reserva', async () => {
    const c = await cenaRapida();
    const t = 'Museu Inventado, Praça Fictícia 1000-001, 1000-001 Lisboa, Portugal';
    const doLugar = await lugar(c, compartilhar(t));
    const daReserva = await reserva(c, t);
    const pedidos = geoapify();
    expect(await lerTudo(c.leitor, c.viagem, pedidos)).toEqual([
      ['endereco', 'busca'],
      ['raio', 'ficha'],
      ['endereco', 'busca'],
    ]);
    expect(pedidos[0]!.texto).toBe('Praça Fictícia 1000-001, 1000-001 Lisboa, Portugal');
    expect(await um(c.leitor, c.viagem, doLugar)).toMatchObject({ pontoAproximado: PONTO });
    expect(await um(c.leitor, c.viagem, daReserva, 'reservas')).toMatchObject({ pontoAproximado: PONTO });
  });

  it('C28b: com pino, nenhum pedido de endereço, mesmo com número e CEP no texto', async () => {
    const c = await cenaRapida();
    await lugar(c, barra(comNumero('Museu Inventado')));
    const pedidos = geoapify();
    await ler(c.leitor, c.viagem);
    expect(quais(pedidos)).toEqual(['raio', 'ficha']);
  });

  describe('C28b e C35 (P283): o nome igual com outro CEP', () => {
    const outros = (n: number) => ({
      results: Array.from({ length: n }, (_, i) => ({
        ...resultado('Museu Inventado', { postcode: `2000-00${i}`, lat: PONTO.lat + i / 10 }).results[0],
      })),
    });
    it.each([
      ['endereço recusado, o único: serve', comNumero, 1, true],
      ['endereço recusado, um de dois: não serve', comNumero, 2, false],
      ['F12, C16: sem pedido de endereço, um de dois: não serve', texto, 2, false],
      ['sem pedido de endereço, o único: serve', texto, 1, true],
    ] as const)('C28b: %s, no lugar e na reserva', async (_, montar, n, serve) => {
      const c = await cenaRapida();
      const doLugar = await lugar(c, compartilhar(montar('Museu Inventado')));
      const daReserva = await reserva(c, montar('Museu Inventado'));
      const pedidos = geoapify(acharMenos({ busca: () => outros(n) }));
      await lerTudo(c.leitor, c.viagem, pedidos, 'reservas');
      const esperado = serve ? { ...COM_PONTO(), osm_estado: 'achou' } : { osm_lat: null, osm_estado: 'nao_achou' };
      expect(await colunas('lugar', doLugar)).toMatchObject(esperado);
      expect(await colunas('reserva', daReserva)).toMatchObject(esperado);
    });
  });
});

describe('C33 e C38 (P282): a etapa do tipo', () => {
  /** Um lugar pronto para a etapa do tipo: com pino, ou com o ponto já achado. */
  const formas = ['com pino', 'com ponto achado'] as const;
  async function pronto(forma: (typeof formas)[number], responder: Responder = achar) {
    const c = await cenaRapida();
    const id = await lugar(c, forma === 'com pino' ? barra('Museu Inventado') : compartilhar(texto('Museu Inventado')));
    if (forma === 'com ponto achado') {
      geoapify();
      await ler(c.leitor, c.viagem);
      vi.restoreAllMocks();
      await liberar();
    }
    const ponto = forma === 'com pino' ? {} : COM_PONTO();
    expect(await colunas('lugar', id)).toEqual({ ...VAZIAS, ...ponto });
    return { c, id, ponto, pedidos: geoapify(responder) };
  }
  const SEM_TIPO = { name: 'Museu Inventado', amenity: 'bank', wikidata: 'Q700' };

  it.each<[string, Partial<Record<Pedido['qual'], Responder>>, Pedido['qual'][]]>([
    ['nada no raio', { raio: () => ({ results: [] }) }, ['raio', 'vizinhos']],
    ['outro nome no raio', { raio: () => resultado('Loja Vizinha') }, ['raio', 'vizinhos']],
    [
      'o nome certo, mas não é estabelecimento',
      { raio: () => resultado('Museu Inventado', { result_type: 'street' }) },
      ['raio', 'vizinhos'],
    ],
    ['ficha sem tipo', { ficha: () => ficha(SEM_TIPO) }, ['raio', 'ficha', 'vizinhos']],
  ])('C33: %s: um pedido de 20 vizinhos, e valem os dados do vizinho', async (_, outras, esperados) => {
    for (const forma of formas) {
      const { c, id, ponto, pedidos } = await pronto(
        forma,
        acharMenos({
          ...outras,
          // O achado não tem Wikidata: o da ficha não pode sobrar.
          vizinhos: () =>
            vizinhos({ name: 'Loja Vizinha', shop: 'books' }, { name: 'Museu Inventado', tourism: 'museum' }),
        }),
      );
      await ler(c.leitor, c.viagem);
      expect(quais(pedidos), forma).toEqual(esperados);
      const q = pedidos.at(-1)!.url.searchParams;
      expect(q.get('limit')).toBe('20');
      expect(q.get('categories')!.split(',').sort()).toEqual(
        'tourism,entertainment,catering,commercial,accommodation,leisure,heritage,religion'.split(',').sort(),
      );
      const centro = forma === 'com pino' ? '-45.6789,12.3456' : `${PONTO.lng},${PONTO.lat}`;
      expect(q.get('filter')).toBe(`circle:${centro},150`);
      expect(await colunas('lugar', id), forma).toMatchObject({
        osm_lat: null,
        ...ponto,
        osm_estado: 'achou',
        osm_ref: 'W124',
        osm_wikidata: null,
      });
      expect(await um(c.leitor, c.viagem, id)).toMatchObject({ tipoLugar: 'museu' });
      vi.restoreAllMocks();
      await liberar();
    }
  });

  it.each([
    ['com pino', 'nao_achou'],
    ['com ponto achado', 'achou'],
  ] as const)(
    'C38: ficha sem tipo e nenhum vizinho, %s: a referência e o Wikidata ficam, com %s',
    async (forma, estado) => {
      const { c, id, ponto, pedidos } = await pronto(forma, acharMenos({ ficha: () => ficha(SEM_TIPO) }));
      expect(await lerTudo(c.leitor, c.viagem, pedidos)).toEqual([['raio', 'ficha', 'vizinhos']]);
      expect(await colunas('lugar', id)).toMatchObject({
        osm_lat: null,
        ...ponto,
        osm_estado: estado,
        osm_ref: 'R700',
        osm_wikidata: 'Q700',
      });
      expect(await um(c.leitor, c.viagem, id)).toMatchObject({ tipoLugar: null });
    },
  );

  const falhas: [string, Responder][] = [
    // As outras falhas (401, 403, 429, rede) estão no C24.
    ['status 500', status(500)],
    ['resposta ilegível', () => new Response('<html>')],
  ];
  const passos: [Pedido['qual'], Pedido['qual'][]][] = [
    ['raio', ['raio']],
    ['ficha', ['raio', 'ficha']],
    ['vizinhos', ['raio', 'ficha', 'vizinhos']],
  ];
  it.each(passos.flatMap(([passo, ate]) => falhas.map(([nome, falhar]) => [passo, nome, ate, falhar] as const)))(
    'C33: falha no pedido "%s" (%s): pendente, com uma tentativa, e o ponto fica; depois de 1 hora, só a etapa do tipo',
    async (passo, _, ate, falhar) => {
      for (const forma of formas) {
        const semTipo = { ficha: () => ficha(SEM_TIPO) };
        const { c, id, ponto, pedidos } = await pronto(forma, acharMenos({ ...semTipo, [passo]: falhar }));
        await ler(c.leitor, c.viagem);
        expect(quais(pedidos), forma).toEqual(ate);
        expect(await colunas('lugar', id), forma).toMatchObject({
          osm_lat: null,
          ...ponto,
          osm_estado: null,
          osm_em: expect.any(Number) as number,
          osm_tentativas: 1,
        });
        await lerDeNovo(c.leitor, c.viagem);
        expect(pedidos, `${forma}: antes de 1 hora`).toHaveLength(ate.length);
        vi.restoreAllMocks();
        await ultimaTentativaHa(id, HORA + 60_000);
        const depois = geoapify();
        expect(await lerTudo(c.leitor, c.viagem, depois), forma).toEqual([['raio', 'ficha']]);
        expect(await colunas('lugar', id), forma).toMatchObject({ ...ponto, osm_estado: 'achou', osm_ref: 'R700' });
        vi.restoreAllMocks();
        await liberar();
      }
    },
  );

  it('C33 (P286): ficha com `features` vazio conta como sem tipo: segue para os vizinhos e não gasta tentativa', async () => {
    const vizinho = { vizinhos: () => vizinhos({ name: 'Museu Inventado', tourism: 'museum' }) };
    const vazia = { ficha: () => ({ features: [] }) };
    for (const forma of formas) {
      const rodar = async (outras: Partial<Record<Pedido['qual'], Responder>>) => {
        const { c, id, ponto, pedidos } = await pronto(forma, acharMenos(outras));
        await ler(c.leitor, c.viagem);
        const linha = await colunas('lugar', id);
        expect(linha, forma).toMatchObject(ponto);
        vi.restoreAllMocks();
        await liberar();
        return { pedidos: quais(pedidos), linha };
      };
      // A spec não diz quanto o contador vale num item terminado: a régua é a ficha preenchida e sem tipo, que não é falha.
      const regua = await rodar({ ficha: () => ficha(SEM_TIPO), ...vizinho });
      const comVizinho = await rodar({ ...vazia, ...vizinho });
      const semVizinho = await rodar(vazia);
      for (const r of [comVizinho, semVizinho]) {
        expect(r.pedidos, forma).toEqual(['raio', 'ficha', 'vizinhos']);
        expect(r.linha.osm_tentativas, forma).toBe(regua.linha.osm_tentativas);
      }
      expect(comVizinho.linha, forma).toMatchObject({ osm_estado: 'achou', osm_ref: 'W123' });
      const estado = forma === 'com pino' ? 'nao_achou' : 'achou';
      expect(semVizinho.linha, forma).toMatchObject({ osm_estado: estado, osm_ref: null });
      // Controle: sem `features` nenhum, a ficha é ilegível: a vez para ali e gasta uma tentativa.
      const ilegivel = await rodar({ ficha: () => ({}), ...vizinho });
      expect(ilegivel.pedidos, forma).toEqual(['raio', 'ficha']);
      expect(ilegivel.linha, forma).toMatchObject({ osm_estado: null, osm_tentativas: 1 });
    }
  });

  it('C33: as falhas da etapa do ponto não contam na do tipo: ao achar o ponto, zera a hora e as tentativas', async () => {
    const c = await cenaRapida();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    await env.DB.prepare('UPDATE lugar SET osm_tentativas = 4, osm_em = ? WHERE id = ?')
      .bind(agora() - 2 * HORA, id)
      .run();
    const pedidos = geoapify(acharMenos({ raio: status(503) }));
    await ler(c.leitor, c.viagem);
    expect(await colunas('lugar', id)).toEqual({ ...VAZIAS, ...COM_PONTO() });
    // Sem esperar 1 hora, e com as 5 tentativas inteiras.
    for (let n = 1; n <= 6; n++) {
      await lerDeNovo(c.leitor, c.viagem);
      await ultimaTentativaHa(id, HORA + 60_000);
    }
    expect(quais(pedidos)).toEqual(['busca', 'raio', 'raio', 'raio', 'raio', 'raio']);
    expect(await colunas('lugar', id)).toMatchObject({ ...COM_PONTO(), osm_estado: null, osm_tentativas: 5 });
  });

  it('Borda: lugar excluído durante a etapa do tipo: nada é gravado, e a leitura seguinte funciona', async () => {
    const { c, id } = await pronto('com ponto achado');
    vi.restoreAllMocks();
    const pedidos = geoapify(async (p, sinal) => {
      if (p.qual === 'raio') exigir(await c.criador.pedir('DELETE', `${V(c.viagem)}/lugares/${id}`), 204);
      return achar(p, sinal);
    });
    await ler(c.leitor, c.viagem);
    expect(pedidos.length).toBeGreaterThan(0);
    expect(await colunas('lugar', id)).toBeNull();
    expect(await lerDeNovo(c.leitor, c.viagem)).toEqual([]);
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
      // Se a resposta esperasse a busca, este await só terminaria no limite de 8 s do pedido, com `fim` preenchido.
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

/** Nunca dois ao mesmo tempo, e 0,5 s entre os começos (folga de 5 ms do relógio). */
const conferirFila = (pedidos: Pedido[]) => {
  for (const [i, p] of pedidos.entries()) {
    expect(p.fim, `pedido ${i} sem fim`).not.toBeNull();
    const antes = pedidos[i - 1];
    if (!antes) continue;
    expect(p.abertos, `pedido ${i} começou com outro aberto`).toBe(0);
    expect(p.inicio, `pedido ${i} começou com o ${i - 1} aberto`).toBeGreaterThanOrEqual(antes.fim!);
    expect(p.inicio - antes.inicio, `intervalo antes do pedido ${i}`).toBeGreaterThanOrEqual(495);
  }
};

describe('C26: fila única', () => {
  it('C26 e C37: leituras ao mesmo tempo, em duas viagens, sem soltar a fila à mão: um pedido por vez, e nenhuma etapa repetida', async () => {
    const c = await cenaRapida();
    const outra = await c.criador.criarViagem('Outra');
    for (const i of [0, 1]) await lugar(c, compartilhar(texto(`Museu ${i}`)));
    for (const i of [2, 3]) await lugar(c, compartilhar(texto(`Museu ${i}`)), 'Nome', outra);
    const criador = c.criador;
    criador.enviar = viaBusca();
    const pedidos = geoapify(async (p, sinal) => {
      await demorar(20, sinal);
      await esperar(100);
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
    expect(quais(pedidos), 'de seis leituras, uma só busca, e uma etapa só').toEqual(['busca']);
    // Só o relógio solta a fila. 4 lugares, 2 etapas: 8 vezes. Uma rodada logo atrás da outra, e outra depois do intervalo.
    for (let i = 0; i < 20 && pedidos.length < 12; i++) {
      await rodada();
      await esperar(300);
    }
    await esperar(600);
    await rodada();
    conferirFila(pedidos);
    const por = (qual: Pedido['qual']) =>
      pedidos
        .filter((p) => p.qual === qual)
        .map((p) => p.texto.replace('id-de-', '').split(',')[0])
        .sort();
    for (const qual of ['busca', 'raio', 'ficha'] as const)
      expect(por(qual), qual).toEqual(['Museu 0', 'Museu 1', 'Museu 2', 'Museu 3']);
    expect(pedidos).toHaveLength(12);
  });

  it('C26 e C28b: endereço recusado e nome; raio, ficha e vizinhos: um por vez, com 0,5 s, também de uma vez para a outra', async () => {
    const c = await cena();
    await lugar(c, compartilhar(comNumero('Museu 0')));
    const pedidos = geoapify(acharMenos({ ficha: () => ficha({ name: 'Museu 0', amenity: 'bank' }) }));
    const duas = () => Promise.all([ler(c.leitor, c.viagem), ler(c.leitor, c.viagem, 'reservas')]);
    await duas();
    expect(quais(pedidos)).toEqual(['endereco', 'busca']);
    await esperar(550);
    await duas();
    expect(quais(pedidos)).toEqual(['endereco', 'busca', 'raio', 'ficha', 'vizinhos']);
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
    await lerTudo(c.leitor, c.viagem, pedidos);
    const antes = [await fila(), await colunas('lugar', id)];
    for (const rota of ['lugares', 'reservas'] as const) await ler(c.leitor, c.viagem, rota);
    expect([await fila(), await colunas('lugar', id)]).toEqual(antes);
    expect(quais(pedidos)).toEqual(['busca', 'raio', 'ficha']);
  });

  it('C34 e borda (muitos lugares): cada leitura faz uma etapa de um item, e os outros não gastam tentativa', async () => {
    const c = await cenaRapida();
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await lugar(c, compartilhar(texto(`Museu ${i}`))));
    const linhas = () => Promise.all(ids.map((id) => colunas('lugar', id)));
    const pedidos = geoapify();
    await ler(c.leitor, c.viagem);
    expect(quais(pedidos)).toEqual(['busca']);
    expect((await linhas()).filter((l) => l.osm_lat === null)).toEqual([VAZIAS, VAZIAS, VAZIAS]);
    // Cada vez fala de um item só.
    for (let feitas = 1; feitas < 8; feitas++) {
      const antes = pedidos.length;
      await lerDeNovo(c.leitor, c.viagem);
      const vez = pedidos.slice(antes);
      expect([['busca'], ['raio', 'ficha']]).toContainEqual(quais(vez));
      expect(new Set(vez.map((p) => p.texto.replace('id-de-', '').split(',')[0])).size).toBe(1);
    }
    expect((await linhas()).map((l) => l.osm_estado)).toEqual(['achou', 'achou', 'achou', 'achou']);
    await lerDeNovo(c.leitor, c.viagem);
    expect(pedidos).toHaveLength(12);
  });

  it.each([
    ['faltam 9 s: o pedido seguinte acontece', 16_000, ['raio', 'ficha', 'vizinhos']],
    ['faltam 7 s: não começa, porque o prazo de 8 s passaria da trava', 18_000, ['raio', 'ficha']],
  ] as const)('C34: nenhum pedido começa se puder passar da trava de 25 s: %s', async (_, salto, esperados) => {
    const c = await cena();
    const id = await lugar(c, barra('Museu Inventado'));
    const relogio = Date.now.bind(Date);
    const pedidos = geoapify(
      acharMenos({
        ficha: () => {
          // A ficha chega com o relógio adiantado.
          vi.spyOn(Date, 'now').mockImplementation(() => relogio() + salto);
          return ficha({ name: 'Museu Inventado', amenity: 'bank' });
        },
      }),
    );
    await ler(c.leitor, c.viagem);
    expect(quais(pedidos)).toEqual(esperados);
    if (salto > 17_000) expect((await colunas('lugar', id)).osm_estado, 'continua pendente').toBeNull();
  });

  it('C34 (P280): o pior caso, três pedidos de 7,9 s: o resultado é gravado, e ninguém mais busca até o fim', async () => {
    const c = await cena();
    const ids = [await lugar(c, barra('Museu Inventado')), await lugar(c, barra('Museu Novo'))];
    c.criador.enviar = viaApp(COM_CHAVE);
    // Só o relógio anda: cada resposta chega 7,9 s depois do pedido, sem esperar de verdade.
    const relogio = Date.now.bind(Date);
    let salto = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => relogio() + salto);
    let primeiro = '';
    const durante: number[] = [];
    const pedidos = geoapify(async (p, sinal) => {
      primeiro ||= p.texto;
      salto += 7_900;
      durante.push(Number((await fila())[0]!.ate) - Date.now());
      // No fim de cada pedido, outra leitura encontra a trava ainda valendo. A guarda evita a volta sem fim.
      if (durante.length <= 3) await ler(c.criador, c.viagem);
      if (p.qual === 'vizinhos') return vizinhos({ name: primeiro, tourism: 'museum' });
      return p.qual === 'ficha' ? ficha({ name: primeiro, amenity: 'bank' }) : achar(p, sinal);
    });
    await ler(c.leitor, c.viagem);
    expect(quais(pedidos)).toEqual(['raio', 'ficha', 'vizinhos']);
    const total = pedidos[2]!.fim! - pedidos[0]!.inicio;
    expect(total).toBeGreaterThanOrEqual(23_700);
    expect(total).toBeLessThan(25_000);
    for (const falta of durante) expect(falta, 'a trava ainda não venceu').toBeGreaterThan(0);
    const linhas = await Promise.all(ids.map((id) => colunas('lugar', id)));
    const [buscado, outro] = primeiro === 'Museu Inventado' ? linhas : linhas.reverse();
    expect(buscado).toMatchObject({ osm_estado: 'achou', osm_ref: 'W123' });
    expect(outro).toEqual(VAZIAS);
  });

  it('C24/Interface: sem resposta em 8 s, desiste do pedido e conta uma tentativa', async () => {
    const c = await cena();
    const id = await lugar(c, compartilhar(texto('Museu Inventado')));
    const pedidos = geoapify(async (p, sinal) => {
      await demorar(12_000, sinal);
      return achar(p, sinal);
    });
    await ler(c.leitor, c.viagem);
    expect(pedidos).toHaveLength(1);
    const ms = pedidos[0]!.fim! - pedidos[0]!.inicio;
    expect(ms).toBeGreaterThan(7_500);
    expect(ms).toBeLessThan(10_000);
    expect(await colunas('lugar', id)).toMatchObject({ osm_estado: null, osm_tentativas: 1 });
  });
});

describe('C37: soltar a fila', () => {
  const ate = async () => Number((await fila())[0]!.ate);
  const mudarAte = (ms: number) => env.DB.prepare('UPDATE busca_osm SET ate = ?').bind(ms).run();
  /** 0,5 s depois do resultado, e não 25 s depois do começo. */
  const conferirSolta = async (desde: number, rotulo = '') => {
    const v = await ate();
    expect(v - agora(), rotulo).toBeLessThanOrEqual(505);
    expect(v - desde, rotulo).toBeGreaterThanOrEqual(495);
  };

  it('C37: depois do resultado, a leitura imediata não busca; passado 0,5 s, a seguinte busca o próximo, sem esperar 25 s', async () => {
    const c = await cena();
    await lugar(c, compartilhar(texto('Museu 0')));
    await lugar(c, barra('Museu 1'));
    const pedidos = geoapify();
    for (const total of [1, 2, 3]) {
      const antes = pedidos.length;
      await ler(c.leitor, c.viagem);
      const feitos = pedidos.length;
      expect(feitos, `vez ${total}`).toBeGreaterThan(antes);
      await conferirSolta(pedidos.at(-1)!.fim!, `vez ${total}`);
      await ler(c.leitor, c.viagem);
      expect(pedidos, `logo depois da vez ${total}`).toHaveLength(feitos);
      await esperar(550);
    }
    expect(pedidos).toHaveLength(5);
    conferirFila(pedidos);
  });

  it('C37: todo resultado solta a fila: nao_achou nas duas etapas e ponto da reserva; pino solto não a segura', async () => {
    const casos: [string, Responder, (c: Cenario) => Promise<string>][] = [
      ['ponto não achado', nada, (c) => lugar(c, compartilhar(texto('Museu Inventado')))],
      ['tipo não achado', nada, (c) => lugar(c, barra('Museu Inventado'))],
      ['reserva', achar, (c) => reserva(c, texto('Pousada Inventada'))],
    ];
    for (const [nome, responder, criar] of casos) {
      const c = await cenaRapida();
      await criar(c);
      geoapify(responder);
      await liberar();
      const comeco = agora();
      await ler(c.leitor, c.viagem);
      await conferirSolta(comeco, nome);
      vi.restoreAllMocks();
    }
    // Pino solto: resultado sem pedido. Não há intervalo a guardar, então basta a fila não ficar presa.
    const c = await cenaRapida();
    const id = await lugar(c, 'https://maps.google.com/?q=12.3456,-45.6789');
    const pedidos = geoapify();
    await lerDeNovo(c.leitor, c.viagem);
    expect((await colunas('lugar', id)).osm_estado).toBe('nao_achou');
    expect(pedidos).toEqual([]);
    expect((await ate()) - agora()).toBeLessThanOrEqual(505);
  });

  it.each(['busca', 'raio', 'ficha', 'vizinhos'] as const)(
    'C37: falha no pedido "%s": a trava não é solta, e a leitura seguinte não busca nem outro item',
    async (passo) => {
      const c = await cenaRapida();
      const primeiro = passo === 'busca' ? compartilhar(texto('Museu 0')) : barra('Museu 0');
      const outro = passo === 'busca' ? compartilhar(texto('Museu 1')) : barra('Museu 1');
      await lugar(c, primeiro);
      await lugar(c, outro);
      const pedidos = geoapify(
        acharMenos({ ficha: () => ficha({ name: 'Museu 0', amenity: 'bank' }), [passo]: status(500) }),
      );
      const comeco = agora();
      await ler(c.leitor, c.viagem);
      const feitos = pedidos.length;
      expect(pedidos.at(-1)!.qual).toBe(passo);
      const trava = await ate();
      expect(trava - comeco).toBeGreaterThanOrEqual(25_000);
      expect(trava - comeco).toBeLessThan(27_000);
      await esperar(600);
      await ler(c.leitor, c.viagem);
      expect(pedidos).toHaveLength(feitos);
      expect(await ate()).toBe(trava);
    },
  );

  /** Um pedido que fica aberto até `soltar`. */
  function preso() {
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    let chegou!: () => void;
    const aberto = new Promise<void>((ok) => (chegou = ok));
    return { soltar, solto, chegou, aberto };
  }

  it.each(['a atrasada termina primeiro', 'a atrasada termina por último'])(
    'C37: a vez atrasada, cuja trava passou a outra viagem, não solta a trava da outra: %s',
    async (ordem) => {
      const c = await cenaRapida();
      const outra = await c.criador.criarViagem('Outra');
      await lugar(c, compartilhar(texto('Museu 0')));
      await lugar(c, compartilhar(texto('Museu 1')), 'Nome', outra);
      await lugar(c, compartilhar(texto('Museu 2')));
      c.criador.enviar = viaBusca();
      const [a, b] = [preso(), preso()];
      const pedidos = geoapify(async (p, sinal) => {
        const x = p.texto.startsWith('Museu 1') ? b : a;
        x.chegou();
        await x.solto;
        return achar(p, sinal);
      });
      const vezA = ler(c.leitor, c.viagem);
      await a.aberto;
      const travaA = await ate();
      // A trava de A vence com o pedido dela ainda aberto, e B pega a fila.
      await esperar(26_000);
      const vezB = ler(c.criador, outra);
      await b.aberto;
      const travaB = await ate();
      expect(travaB).toBeGreaterThan(travaA);
      expect(pedidos).toHaveLength(2);
      if (ordem === 'a atrasada termina primeiro') {
        a.soltar();
        await vezA;
        expect(await ate(), 'a trava de B continua inteira').toBe(travaB);
        // Com B ainda buscando, nenhuma leitura entra, mesmo passado o 0,5 s.
        await esperar(600);
        await ler(c.leitor, c.viagem);
        expect(pedidos).toHaveLength(2);
        b.soltar();
        await vezB;
        await conferirSolta(pedidos[1]!.fim!);
      } else {
        b.soltar();
        await vezB;
        // Uma terceira vez, de quem quer que seja, já pegou a fila.
        const terceira = agora() + 20_000;
        await mudarAte(terceira);
        a.soltar();
        await vezA;
        expect(await ate(), 'a trava da terceira continua inteira').toBe(terceira);
      }
    },
  );

  it.each(['raio', 'ficha', 'vizinhos'] as const)(
    'C37: na etapa do tipo, a trava trocada durante o pedido "%s" também não é solta, com resultado ou com falha',
    async (passo) => {
      for (const falha of [false, true]) {
        const c = await cenaRapida();
        await lugar(c, barra('Museu Inventado'));
        await liberar();
        const deOutra = agora() + 40_000;
        let trocou = false;
        geoapify(async (p, sinal) => {
          if (p.qual === passo) {
            await mudarAte(deOutra);
            trocou = true;
            if (falha) return new Response(null, { status: 500 });
          }
          return p.qual === 'ficha' ? ficha({ name: 'Museu Inventado', amenity: 'bank' }) : achar(p, sinal);
        });
        await ler(c.leitor, c.viagem);
        expect(trocou).toBe(true);
        expect(await ate(), falha ? 'falha' : 'resultado').toBe(deOutra);
        vi.restoreAllMocks();
      }
    },
  );
});

describe('C27: a reserva muda de link', () => {
  /** Uma reserva com o ponto já achado. */
  async function comPonto() {
    const c = await cenaRapida();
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
    await liberar();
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
    const c = await cenaRapida();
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

  const PREDIO = { lat: 38.75432, lng: -9.17654 };
  const predio = resultado('Pousada Inventada', {
    result_type: 'building',
    housenumber: '10',
    lat: PREDIO.lat,
    lon: PREDIO.lng,
  });
  it.each<[string, Responder, Partial<Colunas>]>([
    ['aceito', () => predio, { ...COM_PONTO(PREDIO), osm_estado: 'achou' }],
    // Recusado, a busca segue pelo nome do link antigo.
    ['recusado', () => ({ results: [] }), { ...COM_PONTO(), osm_estado: 'achou' }],
    ['que falha', status(500), { osm_lat: null, osm_estado: null, osm_tentativas: 1 }],
  ])(
    'C27 (P280): a troca durante o pedido do endereço %s: nada do link antigo é gravado no novo; sem troca, é',
    async (_, endereco, semTroca) => {
      for (const troca of [false, true]) {
        const c = await cenaRapida();
        const id = await reserva(c, comNumero('Pousada Inventada'));
        let trocas = 0;
        const pedidos = geoapify(async (p, sinal) => {
          if (p.qual !== 'endereco') return achar(p, sinal);
          if (troca && trocas++ === 0)
            exigir(await editarReserva(c.autor, c.viagem, id, { mapsLink: compartilhar(texto('Museu Novo')) }), 200);
          return endereco(p, sinal);
        });
        await ler(c.leitor, c.viagem, 'reservas');
        expect(pedidos[0]!.qual).toBe('endereco');
        if (!troca) expect(await colunas('reserva', id), 'controle: sem troca').toMatchObject(semTroca);
        else {
          expect(trocas).toBe(1);
          expect(await colunas('reserva', id), 'com a troca').toEqual(VAZIAS);
          const antes = pedidos.length;
          await lerDeNovo(c.leitor, c.viagem, 'reservas');
          expect(pedidos.slice(antes).map((p) => p.texto.split(',')[0])).toEqual(['Museu Novo']);
          expect(await colunas('reserva', id)).toMatchObject({ ...COM_PONTO(), osm_estado: 'achou' });
        }
        vi.restoreAllMocks();
        await liberar();
      }
    },
  );

  it('Borda: lugar excluído durante a busca: nada é gravado, e a leitura seguinte funciona', async () => {
    const c = await cenaRapida();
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

describe('P287 e P288 (F12): a vez atrasada e o item que muda antes do pedido', () => {
  const OUTRO = { lat: 38.76543, lng: -9.18765 };
  const buscar = (viagem: string, e: Env = COM_CHAVE) => buscarPontos(e as never, viagem, RELOGIO);

  /** A primeira vez fica presa no pedido `passo` por `demora`; outra leitura chega; e só então a primeira termina. */
  async function atrasada(passo: Pedido['qual'], link: string, daPrimeira: Responder, demora = HORA + 60_000) {
    const c = await cenaRapida();
    const id = await lugar(c, link);
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    let chegou!: () => void;
    const aberto = new Promise<void>((ok) => (chegou = ok));
    let presos = 0;
    const pedidos = geoapify(async (p, sinal) => {
      if (p.qual !== passo || presos++ > 0) return achar(p, sinal);
      chegou();
      await solto;
      return daPrimeira(p, sinal);
    });
    const primeira = buscar(c.viagem);
    await aberto;
    await esperar(demora);
    await buscar(c.viagem);
    const daSegunda = await colunas('lugar', id);
    soltar();
    await primeira;
    return { c, id, pedidos, daSegunda, depois: await colunas('lugar', id) };
  }
  const atrasos: [string, Responder][] = [
    ['não achou', nada],
    ['achou outro ponto', (p) => resultado(p.texto.split(',')[0]!, { lat: OUTRO.lat, lon: OUTRO.lng })],
    ['falhou', status(500)],
  ];

  it.each([
    ['ponto', 'busca', compartilhar(texto('Museu Inventado')), COM_PONTO()],
    ['tipo', 'ficha', barra('Museu Inventado'), { osm_estado: 'achou', osm_ref: 'R700' }],
  ] as const)(
    'P287: etapa do %s: a trava de 25 s vence com o pedido aberto: o item não é buscado de novo, e o resultado atrasado é gravado',
    async (_, passo, link, gravado) => {
      const r = await atrasada(passo, link, achar, 26_000);
      expect(quais(r.pedidos).filter((q) => q === passo)).toHaveLength(1);
      expect(r.daSegunda).toMatchObject({ osm_estado: null, osm_lat: null });
      expect(r.depois).toMatchObject(gravado);
    },
  );

  // Só passando 1 hora o item volta a ser buscado; o prazo de 8 s não deixa isso acontecer, mas a gravação se protege.
  it.each(atrasos)(
    'P287: etapa do ponto: 1 hora depois, a segunda vez grava o ponto, e a atrasada, que %s, não muda nada',
    async (_, daPrimeira) => {
      const r = await atrasada('busca', compartilhar(texto('Museu Inventado')), daPrimeira);
      expect(quais(r.pedidos)).toEqual(['busca', 'busca']);
      expect(r.daSegunda).toEqual({ ...VAZIAS, ...COM_PONTO() });
      expect(r.depois).toEqual(r.daSegunda);
      // E a etapa do tipo segue dali.
      await liberar();
      await buscar(r.c.viagem);
      expect(await colunas('lugar', r.id)).toMatchObject({ ...COM_PONTO(), osm_estado: 'achou', osm_ref: 'R700' });
    },
  );

  it.each([
    ['não achou', nada],
    ['falhou', status(500)],
  ] as [string, Responder][])(
    'P287: etapa do tipo: 1 hora depois, a segunda vez grava o tipo, e a atrasada, que %s, não muda nada',
    async (_, daPrimeira) => {
      const r = await atrasada('raio', barra('Museu Inventado'), daPrimeira);
      expect(r.daSegunda).toMatchObject({ osm_estado: 'achou', osm_ref: 'R700' });
      expect(r.depois).toEqual(r.daSegunda);
    },
  );

  /** O D1 de verdade, com uma ação logo antes da primeira escrita. */
  function comAntesDeEscrever(acao: () => Promise<void>): { e: Env; aconteceu: () => boolean } {
    let feita = false;
    const antes = async () => {
      if (feita) return;
      feita = true;
      await acao();
    };
    const reais = new WeakMap<object, D1PreparedStatement>();
    const embrulhar = (real: D1PreparedStatement): D1PreparedStatement => {
      const depois =
        (nome: 'run' | 'all' | 'first' | 'raw') =>
        async (...a: unknown[]) => {
          await antes();
          return (real[nome] as (...x: unknown[]) => unknown)(...a);
        };
      const falsa = {
        bind: (...a: unknown[]) => embrulhar(real.bind(...a)),
        run: depois('run'),
        all: depois('all'),
        first: depois('first'),
        raw: depois('raw'),
      } as unknown as D1PreparedStatement;
      reais.set(falsa, real);
      return falsa;
    };
    const DB = {
      prepare: (sql: string) => {
        const real = env.DB.prepare(sql);
        return /^\s*(update|insert|delete|with)/i.test(sql) ? embrulhar(real) : real;
      },
      batch: async (l: D1PreparedStatement[]) => {
        await antes();
        return env.DB.batch(l.map((x) => reais.get(x) ?? x));
      },
    };
    return { e: { ...COM_CHAVE, DB } as unknown as Env, aconteceu: () => feita };
  }

  it.each(['excluído', 'com outro link'] as const)(
    'P288: o item %s entre a leitura e o começo da vez: nenhum pedido, a fila fica livre, e a leitura seguinte busca o que há',
    async (caso) => {
      const c = await cenaRapida();
      const id = await reserva(c, texto('Pousada Inventada'));
      const pedidos = geoapify();
      const { e, aconteceu } = comAntesDeEscrever(async () => {
        if (caso === 'excluído') exigir(await c.autor.pedir('DELETE', R(c.viagem, id)), 204);
        else exigir(await editarReserva(c.autor, c.viagem, id, { mapsLink: compartilhar(texto('Museu Novo')) }), 200);
      });
      await buscar(c.viagem, e);
      expect(aconteceu()).toBe(true);
      expect(pedidos).toEqual([]);
      expect(Number((await fila())[0]!.ate) - agora(), 'sem os 25 s').toBeLessThanOrEqual(505);
      if (caso === 'excluído') await reserva(c, texto('Museu Novo'));
      await esperar(600);
      await buscar(c.viagem);
      expect(pedidos.map((p) => p.texto.split(',')[0])).toEqual(['Museu Novo']);
    },
  );
});

describe('C17 (F12): migração 0012', () => {
  it('C17: ponto achado pela regra antiga volta a pendente e é buscado de novo; pino, versão e o resto não mudam', async () => {
    const c = await cenaRapida();
    const achado = await lugar(c, compartilhar(comNumero('Museu Inventado')));
    const comPino = await lugar(c, barra('Museu Novo'));
    const pendente = await lugar(c, compartilhar(texto('Museu Pendente')));
    const daReserva = await reserva(c, comNumero('Pousada Inventada'));
    const reservaComPino = await criarReserva(c.autor, c.viagem, { tipo: 'evento', mapsLink: barra('Teatro') });
    const VELHO = { lat: 38.70001, lng: -9.10001 };
    for (const [tabela, id] of [
      ['lugar', achado],
      ['reserva', daReserva],
    ] as const)
      await env.DB.prepare(
        `UPDATE ${tabela} SET osm_lat = ?, osm_lng = ?, osm_estado = 'achou', osm_em = ?, osm_tentativas = 3 WHERE id = ?`,
      )
        .bind(VELHO.lat, VELHO.lng, agora(), id)
        .run();
    // Ponto achado, com a etapa do tipo já feita.
    await env.DB.prepare("UPDATE lugar SET osm_ref = 'W9', osm_wikidata = 'Q9' WHERE id = ?").bind(achado).run();
    const linhas = async () => {
      const r: Record<string, unknown>[] = [];
      for (const t of ['lugar', 'reserva', 'lugar_dia', 'ordem_dia', 'viagem'])
        r.push(...(await env.DB.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()).results);
      return r;
    };
    const semOsm = (l: Record<string, unknown>[]) =>
      l.map((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !k.startsWith('osm_'))));
    // As colunas da 0014 (F10, PR 4) e a da 0015 (PR 6), que saem e voltam vazias abaixo; os lugares dos outros testes podem tê-las cheias.
    await env.DB.prepare(
      'UPDATE lugar SET horario = NULL, ficha_em = NULL, ficha_tentou_em = NULL, ficha_tentativas = 0, nota = NULL',
    ).run();
    const antes = await linhas();
    const pedidos = geoapify(
      acharMenos({
        // O prédio de outra rua, com o mesmo CEP e número: a regra antiga aceitava.
        endereco: () =>
          resultado('Prédio', {
            result_type: 'building',
            housenumber: '10',
            street: 'Rua Trocada',
            lat: VELHO.lat,
            lon: VELHO.lng,
          }),
      }),
    );

    // A 0013 (PR 3b) vem junto e cria tabelas: saem antes, para ela poder rodar de novo.
    // A 0019 (F16, PR 4b) também: a capa, que nenhum teste daqui preenche.
    await env.DB.prepare('DROP TABLE capa').run();
    // E a 0020 (F19): o checklist, que nenhum teste daqui preenche.
    for (const t of ['checklist_marca', 'checklist_item']) await env.DB.prepare(`DROP TABLE ${t}`).run();
    for (const t of ['trecho', 'uso_transitous']) await env.DB.prepare(`DROP TABLE ${t}`).run();
    // A 0016, a 0017 e a 0018 (F05) também: os gastos, as versões, os acertos, a cotação e a moeda do grupo, que volta vazia; nenhum teste daqui a preenche.
    for (const t of ['gasto_versao', 'acerto', 'gasto_parte', 'gasto', 'cotacao'])
      await env.DB.prepare(`DROP TABLE ${t}`).run();
    await env.DB.prepare('ALTER TABLE viagem DROP COLUMN moeda_gastos').run();
    // A 0014 e a 0015 também, e criam colunas.
    for (const col of ['horario', 'ficha_em', 'ficha_tentou_em', 'ficha_tentativas', 'nota'])
      await env.DB.prepare(`ALTER TABLE lugar DROP COLUMN ${col}`).run();
    await env.DB.prepare("DELETE FROM d1_migrations WHERE name >= '0012'").run();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

    expect(semOsm(await linhas())).toEqual(semOsm(antes));
    expect(await colunas('lugar', achado)).toEqual(VAZIAS);
    expect(await colunas('reserva', daReserva)).toEqual(VAZIAS);
    for (const id of [comPino, pendente]) expect(await colunas('lugar', id)).toEqual(VAZIAS);

    await lerTudo(c.leitor, c.viagem, pedidos, 'reservas');
    expect(await um(c.leitor, c.viagem, achado)).toMatchObject({ pontoAproximado: PONTO, tipoLugar: 'museu' });
    expect(await um(c.leitor, c.viagem, daReserva, 'reservas')).toMatchObject({ pontoAproximado: PONTO });
    expect(await um(c.leitor, c.viagem, comPino)).toMatchObject({ ponto: { lat: 12.3456, lng: -45.6789 } });
    expect(await um(c.leitor, c.viagem, reservaComPino, 'reservas')).toMatchObject({
      ponto: { lat: 12.3456, lng: -45.6789 },
      pontoAproximado: null,
    });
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
      // A primeira volta é a etapa do ponto; o sucesso dela deixa o lugar na do tipo.
      const primeiros = [montar === comNumero ? 'endereco' : 'busca', 'raio'];
      for (const [i, primeiro] of primeiros.entries())
        for (const [caso, responder] of casos) {
          const nome = `${primeiro}: ${caso}`;
          const pedidos = geoapify(responder);
          for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
            vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void registro.push(a.map(emTexto).join(' ')));
          await liberar();
          await env.DB.prepare('UPDATE lugar SET osm_em = NULL, osm_tentativas = 0 WHERE id = ?').bind(id).run();
          const respostas = [];
          for (const rota of ['lugares', 'reservas'])
            respostas.push(await c.leitor.pedir('GET', `${V(c.viagem)}/${rota}`));
          vi.restoreAllMocks();
          expect(pedidos[0]?.qual, nome).toBe(primeiro);
          if (caso === 'sucesso' && i === 1) expect(quais(pedidos)).toContain('ficha');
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
