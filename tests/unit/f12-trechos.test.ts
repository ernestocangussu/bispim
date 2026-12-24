import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chaveDoTrecho, dataDeReferencia } from '../../src/shared/trecho';
import type { Resposta } from './aparelho';
import {
  cenario,
  criarReserva,
  editarReserva,
  exigir,
  linkDoLugar,
  tirar,
  V,
  viaApp,
  type Cenario,
  type Env,
} from './f03-apoio';
import type { Pessoa } from './f14-apoio';

// F12, PR 3b, pela API: GET e POST /api/viagens/:id/trechos (C19 a C24): respostas, permissões, validades, reserva da linha,
// teto do dia, o que vai ao serviço e o que não vai ao log. Funções puras: tests/scripts/f12-trechos.test.ts; tela:
// tests/e2e/f12-tempos.spec.ts. O Transitous falso é um espião no fetch do isolado (o Worker roda no mesmo), que recusa
// qualquer outro endereço. O relógio das validades é o do banco: o teste envelhece a linha. Lugares inventados.

vi.setConfig({ testTimeout: 60_000 });

const FALSO = 'http://transitous.falso.test';
const [SEGUNDO, MINUTO, HORA] = [1000, 60_000, 3_600_000] as const;
const DIA = 24 * HORA;
const TETO = 300;

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare('DELETE FROM trecho'), env.DB.prepare('DELETE FROM uso_transitous')]);
});
afterEach(() => void vi.restoreAllMocks());

// ---------- Transitous falso ----------
interface Pedido {
  url: URL;
  metodo: string;
  cabecalhos: Headers;
  corpo: string;
}
type Responder = (hora: string, sinal: AbortSignal | null) => unknown;
/** Uma opção que sai `espera` min depois da hora pedida e dura `min`. */
const opcao =
  (min: number, espera = 1) =>
  (hora: string) => {
    const em = (m: number) => new Date(Date.parse(hora) + m * MINUTO).toISOString().replace('.000', '');
    return { itineraries: [{ startTime: em(espera), endTime: em(espera + min), duration: min * 60 }] };
  };
const vazia = () => ({ itineraries: [] });
const status = (codigo: number) => () => new Response('{}', { status: codigo });
/** `responder` devolve o corpo em JSON, uma Response, ou lança. */
function transitous(responder: Responder = opcao(35)): Pedido[] {
  const pedidos: Pedido[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada, init) => {
    const req = new Request(entrada as RequestInfo, init);
    const url = new URL(req.url);
    if (url.origin !== FALSO) throw new Error(`pedido para fora: ${url.origin}`);
    pedidos.push({ url, metodo: req.method, cabecalhos: req.headers, corpo: await req.text() });
    const r = await responder(url.searchParams.get('time')!, init?.signal ?? req.signal);
    return r instanceof Response ? r : Response.json(r);
  });
  return pedidos;
}
/** Segura as respostas até `soltar`; `chegou(n)` espera o n-ésimo pedido. */
function segurado(pedidosDe: (r: Responder) => Pedido[]) {
  let soltar!: () => void;
  const solto = new Promise<void>((ok) => (soltar = ok));
  const pedidos = pedidosDe(async (hora) => {
    await solto;
    return opcao(35)(hora);
  });
  return { pedidos, soltar, chegou: (n: number) => vi.waitFor(() => expect(pedidos).toHaveLength(n), 5000) };
}

// ---------- Banco ----------
const linhas = async (viagem?: string) =>
  (
    await env.DB.prepare(`SELECT * FROM trecho ${viagem ? 'WHERE viagem_id = ?' : ''} ORDER BY viagem_id, chave`)
      .bind(...(viagem ? [viagem] : []))
      .all<{ viagem_id: string; chave: string; minutos: number | null; estado: string; em: number }>()
  ).results;
const envelhecer = (ms: number) => env.DB.prepare('UPDATE trecho SET em = em - ?').bind(ms).run();
const hojeUtc = () => new Date().toISOString().slice(0, 10);
const uso = async () =>
  (await env.DB.prepare('SELECT * FROM uso_transitous ORDER BY dia').all<{ dia: string; pedidos: number }>()).results;
const gastar = (pedidos: number, dia = hojeUtc()) =>
  env.DB.prepare('INSERT OR REPLACE INTO uso_transitous (dia, pedidos) VALUES (?, ?)').bind(dia, pedidos).run();

// ---------- Cena ----------
const LNG = -45.6;
const ponto = (lat: number) => ({ lat, lng: LNG });
const chave = (de: number, para: number) => chaveDoTrecho(ponto(de), ponto(para));
const T = (viagem: string) => `${V(viagem)}/trechos`;
let proximo = 0x700;
const link = (lat: number) => linkDoLugar('Lugar', lat, LNG).replace('0x0:0x0', `0x${(proximo++).toString(16)}:0x7`);
async function lugar(p: Pessoa, viagem: string, lat: number): Promise<string> {
  const r = await p.pedir('POST', `${V(viagem)}/lugares`, { mapsLink: link(lat), nome: 'Lugar' });
  exigir(r, 201);
  return r.json!.id as string;
}
const [LA, LB, LC] = [12.3, 12.36, 12.42] as const;
const K = chave(LA, LB);
/** O cenário da F03 com dois lugares a 8 km um do outro. */
async function cena(): Promise<Cenario & { a: string; b: string }> {
  const c = await cenario();
  return { ...c, a: await lugar(c.criador, c.viagem, LA), b: await lugar(c.criador, c.viagem, LB) };
}
const pedir = (p: Pessoa, viagem: string, de: unknown, para: unknown) => p.pedir('POST', T(viagem), { de, para });
async function gravados(p: Pessoa, viagem: string) {
  const r = await p.pedir('GET', T(viagem));
  exigir(r, 200, undefined, 'GET trechos');
  return r.json;
}
function respondeu(r: Resposta, k: string, minutos: number | null, rotulo = '') {
  exigir(r, 200, undefined, rotulo);
  expect(r.json, rotulo).toEqual({ chave: k, minutos });
}
function aguarde(r: Resposta, motivo: 'trecho' | 'falhou' | 'servico', rotulo = '') {
  exigir(r, 202, undefined, rotulo);
  expect(r.json, rotulo).toEqual({ estado: 'aguarde', motivo });
}
const comEnv = (p: Pessoa, extra: Record<string, unknown>) => {
  p.enviar = viaApp({ ...env, ...extra } as unknown as Env);
};

describe('Banco: migração 0013', () => {
  it('Interface: colunas de trecho e uso_transitous, chaves e cascata a partir da viagem', async () => {
    const colunas = async (t: string) =>
      (
        await env.DB.prepare(
          `SELECT name, lower(type) AS tipo, "notnull" AS n, pk > 0 AS pk FROM pragma_table_info('${t}') ORDER BY name`,
        ).all()
      ).results;
    expect(await colunas('trecho')).toEqual([
      { name: 'chave', tipo: 'text', n: 1, pk: 1 },
      { name: 'em', tipo: 'integer', n: 1, pk: 0 },
      { name: 'estado', tipo: 'text', n: 1, pk: 0 },
      { name: 'minutos', tipo: 'integer', n: 0, pk: 0 },
      { name: 'viagem_id', tipo: 'text', n: 1, pk: 1 },
    ]);
    expect(await colunas('uso_transitous')).toEqual([
      { name: 'dia', tipo: 'text', n: 1, pk: 1 },
      { name: 'pedidos', tipo: 'integer', n: 1, pk: 0 },
    ]);
    const fk = await env.DB.prepare(
      `SELECT "table" AS para, "from" AS de, upper(on_delete) AS ao FROM pragma_foreign_key_list('trecho')`,
    ).all();
    expect(fk.results).toEqual([{ para: 'viagem', de: 'viagem_id', ao: 'CASCADE' }]);
  });
});

describe('C19: o tempo é pedido uma vez e gravado', () => {
  it('C19: 200 com a chave e os minutos; depois, ninguém pede de novo, nem outro membro, e o GET traz o mesmo a todos', async () => {
    const c = await cena();
    const pedidos = transitous();
    expect(await gravados(c.criador, c.viagem)).toEqual({});
    respondeu(await pedir(c.criador, c.viagem, c.a, c.b), K, 35);
    expect(await linhas()).toMatchObject([{ viagem_id: c.viagem, chave: K, minutos: 35, estado: 'achou' }]);
    for (const p of [c.criador, c.autor, c.outro]) {
      respondeu(await pedir(p, c.viagem, c.a, c.b), K, 35);
      expect(await gravados(p, c.viagem)).toEqual({ [K]: 35 });
    }
    expect(pedidos).toHaveLength(1);
    expect(await uso()).toEqual([{ dia: hojeUtc(), pedidos: 1 }]);
  });

  it('Borda: a volta é outro trecho, com outro pedido', async () => {
    const c = await cena();
    const pedidos = transitous();
    await pedir(c.criador, c.viagem, c.a, c.b);
    respondeu(await pedir(c.criador, c.viagem, c.b, c.a), chave(LB, LA), 35);
    expect(pedidos).toHaveLength(2);
    expect(await gravados(c.criador, c.viagem)).toEqual({ [K]: 35, [chave(LB, LA)]: 35 });
  });

  it('Interface: entre reserva e lugar; sem o ponto exato, vale o aproximado', async () => {
    const c = await cena();
    const daReserva = await criarReserva(c.autor, c.viagem, { tipo: 'evento', mapsLink: link(LC) });
    const semPino = await criarReserva(c.autor, c.viagem, {
      tipo: 'evento',
      mapsLink: `https://maps.google.com/?q=Teatro+Exemplo,+Rua+Exemplo+1&ftid=0x${(proximo++).toString(16)}:0x7`,
    });
    transitous();
    exigir(await pedir(c.outro, c.viagem, semPino, daReserva), 400, 'sem_ponto');
    await env.DB.prepare("UPDATE reserva SET osm_lat = 12.5, osm_lng = ?, osm_estado = 'achou' WHERE id = ?")
      .bind(LNG, semPino)
      .run();
    respondeu(await pedir(c.outro, c.viagem, c.a, daReserva), chave(LA, LC), 35);
    respondeu(await pedir(c.outro, c.viagem, semPino, daReserva), chave(12.5, LC), 35);
  });
});

describe('C20 e C20b: sem tempo', () => {
  it.each([
    ['lista vazia', vazia],
    ['partida 61 min depois', opcao(35, 61)],
  ])('C20: %s: 200 com null, gravado, e não se pede de novo', async (_, responder) => {
    const c = await cena();
    const pedidos = transitous(responder);
    respondeu(await pedir(c.criador, c.viagem, c.a, c.b), K, null);
    respondeu(await pedir(c.outro, c.viagem, c.a, c.b), K, null);
    expect(await gravados(c.criador, c.viagem)).toEqual({ [K]: null });
    expect(await linhas()).toMatchObject([{ estado: 'sem_rota', minutos: null }]);
    expect(pedidos).toHaveLength(1);
  });

  it('C20: partida 60 min depois serve', async () => {
    const c = await cena();
    transitous(opcao(35, 60));
    respondeu(await pedir(c.criador, c.viagem, c.a, c.b), K, 35);
  });

  it.each<[string, Responder, 'falhou' | 'servico']>([
    ['500', status(500), 'falhou'],
    ['404', status(404), 'falhou'],
    ['JSON ilegível', () => new Response('<html>'), 'falhou'],
    ['resposta sem a lista', () => ({ erro: 'x' }), 'falhou'],
    [
      'rede fora',
      () => {
        throw new TypeError('rede fora');
      },
      'falhou',
    ],
    ['429', status(429), 'servico'],
  ])('C20b: %s: 202 agora; "trecho", sem pedido novo, até 1 hora; depois, pede de novo', async (_, ruim, motivo) => {
    const c = await cena();
    let responder: Responder = ruim;
    const pedidos = transitous((h, s) => responder(h, s));
    aguarde(await pedir(c.criador, c.viagem, c.a, c.b), motivo);
    responder = opcao(35);
    aguarde(await pedir(c.criador, c.viagem, c.a, c.b), 'trecho', 'logo depois');
    expect(await gravados(c.criador, c.viagem), 'falha não aparece na leitura').toEqual({});
    // Um trecho que falhou não segura outro.
    respondeu(await pedir(c.criador, c.viagem, c.b, c.a), chave(LB, LA), 35);
    await envelhecer(HORA - MINUTO);
    aguarde(await pedir(c.outro, c.viagem, c.a, c.b), 'trecho', 'aos 59 min');
    expect(pedidos).toHaveLength(2);
    await envelhecer(2 * MINUTO);
    respondeu(await pedir(c.outro, c.viagem, c.a, c.b), K, 35, 'aos 61 min');
    expect(pedidos).toHaveLength(3);
    expect(await uso(), 'a falha conta').toEqual([{ dia: hojeUtc(), pedidos: 3 }]);
  });

  it('C20: o serviço que não responde é largado aos 12 s: 202 "falhou"', async () => {
    const c = await cena();
    transitous(
      (_, sinal) => new Promise((_ok, falha) => sinal?.addEventListener('abort', () => falha(sinal.reason as Error))),
    );
    const inicio = Date.now();
    aguarde(await pedir(c.criador, c.viagem, c.a, c.b), 'falhou');
    const s = (Date.now() - inicio) / 1000;
    expect(s).toBeGreaterThan(11);
    expect(s).toBeLessThan(15);
  });

  it.each([{ TRANSITOUS_URL: '' }, { REPOSITORIO_URL: '' }, { REPOSITORIO_URL: undefined }])(
    'C20: desligado (%o): 202 "servico", sem pedido nem conta; o tempo já gravado ainda responde 200',
    async (vars) => {
      const c = await cena();
      const pedidos = transitous();
      await pedir(c.criador, c.viagem, c.a, c.b);
      const antes = await uso();
      comEnv(c.outro, vars);
      respondeu(await pedir(c.outro, c.viagem, c.a, c.b), K, 35);
      expect(await gravados(c.outro, c.viagem)).toEqual({ [K]: 35 });
      aguarde(await pedir(c.outro, c.viagem, c.b, c.a), 'servico');
      expect(pedidos).toHaveLength(1);
      expect(await uso()).toEqual(antes);
      // Religado, o trecho recusado não ficou marcado como falha.
      await envelhecer(21 * SEGUNDO);
      respondeu(await pedir(c.criador, c.viagem, c.b, c.a), chave(LB, LA), 35);
    },
  );
});

describe('Validade e limpeza', () => {
  it.each<[string, Responder, number | null, number]>([
    ['achou, 30 dias', opcao(35), 35, 30 * DIA],
    ['sem_rota, 6 horas', vazia, null, 6 * HORA],
  ])(
    'Interface: %s: até ali, gravado; depois, some da leitura e é pedido de novo',
    async (_, primeira, min, validade) => {
      const c = await cena();
      let responder = primeira;
      const pedidos = transitous((h, s) => responder(h, s));
      await pedir(c.criador, c.viagem, c.a, c.b);
      responder = opcao(50);
      await envelhecer(validade - MINUTO);
      expect(await gravados(c.outro, c.viagem)).toEqual({ [K]: min });
      respondeu(await pedir(c.outro, c.viagem, c.a, c.b), K, min);
      expect(pedidos).toHaveLength(1);
      await envelhecer(2 * MINUTO);
      expect(await gravados(c.outro, c.viagem)).toEqual({});
      respondeu(await pedir(c.outro, c.viagem, c.a, c.b), K, 50);
      expect(await gravados(c.outro, c.viagem)).toEqual({ [K]: 50 });
      expect(pedidos).toHaveLength(2);
    },
  );

  it('Interface: cada POST apaga as linhas daquela viagem com mais de 30 dias, e só elas', async () => {
    const c = await cena();
    const outra = await c.criador.criarViagem('Outra');
    const por = (viagem: string, k: string, idade: number) =>
      env.DB.prepare("INSERT INTO trecho (viagem_id, chave, minutos, estado, em) VALUES (?, ?, 10, 'achou', ?)")
        .bind(viagem, k, Date.now() - idade)
        .run();
    await por(c.viagem, 'velha', 30 * DIA + HORA);
    await por(c.viagem, 'nova', 30 * DIA - HORA);
    await por(outra, 'velha', 30 * DIA + HORA);
    transitous();
    await pedir(c.criador, c.viagem, c.a, c.b);
    expect((await linhas(c.viagem)).map((l) => l.chave).sort()).toEqual([K, 'nova'].sort());
    expect((await linhas(outra)).map((l) => l.chave)).toEqual(['velha']);
  });
});

describe('C21: a cota do serviço', () => {
  it('C21: cinco pedidos do mesmo trecho ao mesmo tempo: um só ao serviço; os outros esperam', async () => {
    const c = await cena();
    const { pedidos, soltar, chegou } = segurado(transitous);
    const quem = [c.criador, c.autor, c.outro, c.criador, c.autor];
    const respostas = quem.map((p) => pedir(p, c.viagem, c.a, c.b));
    await chegou(1);
    // Os outros quatro respondem com o primeiro ainda aberto.
    let prontas = 0;
    for (const r of respostas) void r.then(() => prontas++);
    await vi.waitFor(() => expect(prontas).toBe(4), 5000);
    soltar();
    const todas = await Promise.all(respostas);
    respondeu(
      todas.find((r) => r.status === 200)!,
      K,
      35,
    );
    for (const r of todas.filter((r) => r.status !== 200)) aguarde(r, 'servico');
    expect(pedidos).toHaveLength(1);
    expect(await uso()).toEqual([{ dia: hojeUtc(), pedidos: 1 }]);
  });

  // O primeiro perde a vez. A resposta dele chega depois da do segundo ou com o segundo ainda aberto.
  it.each([
    ['depois da do segundo', [1, 0]],
    ['com o segundo ainda aberto', [0, 1]],
  ])(
    'C21 e Interface: a reserva da linha vale 20 s: aos 19 ainda espera; aos 21, outra pessoa pede; a resposta atrasada do primeiro, %s, não vale',
    async (_, ordem) => {
      const c = await cena();
      const MINUTOS = [35, 20] as const;
      const soltar: (() => void)[] = [];
      const portas = MINUTOS.map((_, i) => new Promise<void>((ok) => (soltar[i] = ok)));
      let vez = 0;
      const pedidos = transitous(async (hora) => {
        const n = vez++;
        await portas[n];
        return opcao(MINUTOS[n]!)(hora);
      });
      const chegou = (n: number) => vi.waitFor(() => expect(pedidos).toHaveLength(n), 5000);
      const preso = pedir(c.criador, c.viagem, c.a, c.b);
      await chegou(1);
      expect(await linhas()).toMatchObject([{ estado: 'buscando' }]);
      expect(await gravados(c.outro, c.viagem), 'a reserva não aparece na leitura').toEqual({});
      await envelhecer(19 * SEGUNDO);
      aguarde(await pedir(c.outro, c.viagem, c.a, c.b), 'servico');
      expect(pedidos).toHaveLength(1);
      await envelhecer(2 * SEGUNDO);
      const segundo = pedir(c.outro, c.viagem, c.a, c.b);
      await chegou(2);
      const respostas = [preso, segundo] as const;
      for (const n of ordem) {
        soltar[n]!();
        await respostas[n];
      }
      respondeu(await segundo, K, 20);
      expect((await preso).status).toBeLessThan(300);
      expect(await gravados(c.outro, c.viagem), 'fica o do segundo').toEqual({ [K]: 20 });
    },
  );

  it('C21: no teto, 202 "servico" sem pedido; o já gravado ainda responde 200; ontem não conta', async () => {
    const c = await cena();
    const ontem = new Date(Date.now() - DIA).toISOString().slice(0, 10);
    await gastar(TETO, ontem);
    await gastar(TETO - 1);
    const pedidos = transitous();
    respondeu(await pedir(c.criador, c.viagem, c.a, c.b), K, 35, 'o 300º');
    aguarde(await pedir(c.criador, c.viagem, c.b, c.a), 'servico', 'o 301º');
    respondeu(await pedir(c.outro, c.viagem, c.a, c.b), K, 35, 'gravado');
    expect(pedidos).toHaveLength(1);
    expect((await uso()).find((u) => u.dia === hojeUtc())!.pedidos).toBe(TETO);
    // No dia seguinte (o contador de hoje vazio), o recusado é pedido, sem esperar 1 hora.
    await env.DB.prepare('DELETE FROM uso_transitous WHERE dia = ?').bind(hojeUtc()).run();
    await envelhecer(21 * SEGUNDO);
    respondeu(await pedir(c.criador, c.viagem, c.b, c.a), chave(LB, LA), 35, 'dia seguinte');
  });

  it('C21: trechos diferentes ao mesmo tempo, com o serviço fora do ar e 2 pedidos de folga: saem 2, e o contador para em 300', async () => {
    const c = await cena();
    const d = await lugar(c.criador, c.viagem, LC);
    await gastar(TETO - 2);
    const pedidos = transitous(status(500));
    const pares = [
      [c.a, c.b],
      [c.b, c.a],
      [c.a, d],
      [d, c.a],
      [c.b, d],
      [d, c.b],
    ] as const;
    const r = await Promise.all(pares.map(([de, para]) => pedir(c.criador, c.viagem, de, para)));
    expect(pedidos).toHaveLength(2);
    expect(r.map((x) => x.json!.motivo).sort()).toEqual([
      'falhou',
      'falhou',
      'servico',
      'servico',
      'servico',
      'servico',
    ]);
    expect(await uso()).toEqual([{ dia: hojeUtc(), pedidos: TETO }]);
  });
});

describe('C22 e recusas: nada vai ao serviço', () => {
  it('C22: ex-membro, estranho e viagem que não existe: 404 no GET e no POST, mesmo com o tempo gravado; sem sessão, 401', async () => {
    const c = await cena();
    const pedidos = transitous();
    await pedir(c.criador, c.viagem, c.a, c.b);
    await tirar(c);
    const antes = [await linhas(), await uso()];
    for (const [de, para] of [
      [c.a, c.b],
      [c.b, c.a],
    ]) {
      for (const p of [c.ex, c.estranho]) exigir(await pedir(p, c.viagem, de, para), 404, 'nao_encontrado');
      exigir(await pedir(c.criador, crypto.randomUUID(), de, para), 404, 'nao_encontrado');
      expect((await pedir(c.sem, c.viagem, de, para)).status).toBe(401);
    }
    for (const p of [c.ex, c.estranho]) exigir(await p.pedir('GET', T(c.viagem)), 404, 'nao_encontrado');
    expect((await c.sem.pedir('GET', T(c.viagem))).status).toBe(401);
    expect(pedidos).toHaveLength(1);
    expect([await linhas(), await uso()]).toEqual(antes);
  });

  it('C22: item de outra viagem, mesmo da mesma pessoa, ou que não existe: 404', async () => {
    const c = await cena();
    const outra = await c.criador.criarViagem('Outra');
    const deFora = await lugar(c.criador, outra, LC);
    const reservaDeFora = await criarReserva(c.criador, outra, { tipo: 'evento', mapsLink: link(LC) });
    const pedidos = transitous();
    for (const x of [deFora, reservaDeFora, crypto.randomUUID()]) {
      exigir(await pedir(c.criador, c.viagem, c.a, x), 404, 'nao_encontrado');
      exigir(await pedir(c.criador, c.viagem, x, c.b), 404, 'nao_encontrado');
    }
    expect(pedidos).toEqual([]);
    expect(await linhas()).toEqual([]);
    expect(await uso()).toEqual([]);
  });

  it('Interface: 400 "corpo_invalido", inclusive para coordenadas no lugar dos ids', async () => {
    const c = await cena();
    const pedidos = transitous();
    for (const corpo of [
      '{',
      'null',
      '[]',
      {},
      { de: c.a },
      { para: c.b },
      { de: c.a, para: 7 },
      { de: null, para: c.b },
      { de: ponto(LA), para: ponto(LB) },
      { de: c.a, para: c.b, ponto: ponto(LA) },
    ])
      exigir(await c.criador.pedir('POST', T(c.viagem), corpo), 400, 'corpo_invalido', JSON.stringify(corpo));
    expect(pedidos).toEqual([]);
    expect(await uso()).toEqual([]);
  });

  it('Interface: 400 "sem_ponto" de um lado ou do outro, sem pedido', async () => {
    const c = await cena();
    const semPonto = await criarReserva(c.criador, c.viagem, { tipo: 'outro' });
    const pedidos = transitous();
    exigir(await pedir(c.criador, c.viagem, c.a, semPonto), 400, 'sem_ponto');
    exigir(await pedir(c.criador, c.viagem, semPonto, c.b), 400, 'sem_ponto');
    expect(pedidos).toEqual([]);
    expect(await uso()).toEqual([]);
  });
});

describe('C23: o ponto muda e a viagem acaba', () => {
  it('C23: a reserva com outro link: chave nova e pedido novo, com o ponto novo', async () => {
    const c = await cena();
    const r = await criarReserva(c.criador, c.viagem, { tipo: 'evento', mapsLink: link(LC) });
    let responder = opcao(35);
    const pedidos = transitous((h) => responder(h));
    respondeu(await pedir(c.criador, c.viagem, c.a, r), chave(LA, LC), 35);
    exigir(await editarReserva(c.criador, c.viagem, r, { mapsLink: link(12.5) }), 200);
    responder = opcao(50);
    respondeu(await pedir(c.criador, c.viagem, c.a, r), chave(LA, 12.5), 50);
    expect(pedidos.map((p) => Number(p.url.searchParams.get('toPlace')!.split(',')[0]))).toEqual([LC, 12.5]);
    expect(await gravados(c.outro, c.viagem)).toMatchObject({ [chave(LA, 12.5)]: 50 });
  });

  it('C23: excluir a viagem apaga os trechos dela, e só os dela', async () => {
    const c = await cena();
    const outra = await c.criador.criarViagem('Outra');
    const [x, y] = [await lugar(c.criador, outra, LA), await lugar(c.criador, outra, LB)];
    transitous();
    await pedir(c.criador, c.viagem, c.a, c.b);
    await pedir(c.criador, outra, x, y);
    expect(await linhas()).toHaveLength(2);
    exigir(await c.criador.excluir(outra), 204);
    expect((await linhas()).map((l) => l.viagem_id)).toEqual([c.viagem]);
  });
});

describe('C24: o que sai do app', () => {
  it('C24: o pedido leva só coordenadas, hora, os parâmetros da spec e a identificação do app', async () => {
    const c = await cena();
    const pedidos = transitous();
    const hoje = hojeUtc();
    await pedir(c.criador, c.viagem, c.a, c.b);
    const [p] = pedidos as [Pedido];
    expect([p.metodo, p.corpo]).toEqual(['GET', '']);
    expect(p.url.origin + p.url.pathname).toBe(`${FALSO}/api/v6/plan`);
    const { fromPlace, toPlace, time, ...resto } = Object.fromEntries(p.url.searchParams);
    expect(resto).toEqual({
      timetableView: 'false',
      directModes: '',
      detailedLegs: 'false',
      detailedTransfers: 'false',
      realtimeMode: 'OFF',
      timeout: '10',
    });
    expect(fromPlace!.split(',').map(Number)).toEqual([LA, LNG]);
    expect(toPlace!.split(',').map(Number)).toEqual([LB, LNG]);
    expect(Date.parse(time!)).toBe(Date.parse(dataDeReferencia(hoje, LNG)));
    const cabecalhos = [...p.cabecalhos.keys()].filter((h) => h !== 'accept');
    expect(cabecalhos).toEqual(['user-agent']);
    expect(p.cabecalhos.get('user-agent')).toMatch(/^bispim\/\d\S* .*https:\/\/repositorio\.exemplo\.test/i);
    // Nada da pessoa nem da viagem.
    const tudo = decodeURIComponent(p.url.href) + p.cabecalhos.get('user-agent');
    for (const x of [c.viagem, c.a, c.b, c.criador.id, 'Criador', 'Lisboa', 'Lugar']) expect(tudo).not.toContain(x);
  });

  it('Interface: nem coordenada, nem endereço, nem erro do fetch vão para o log', async () => {
    const c = await cena();
    const log: string[] = [];
    const texto = (x: unknown): string =>
      x instanceof Error ? `${x.message} ${x.stack} ${texto(x.cause)}` : typeof x === 'string' ? x : JSON.stringify(x);
    for (const nivel of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, nivel).mockImplementation((...a: unknown[]) => void log.push(a.map(texto).join(' ')));
    let responder: Responder = opcao(35);
    transitous((h, s) => responder(h, s));
    const erroDoFetch: Responder = () => {
      throw new TypeError(`segredo-do-fetch em ${FALSO}/api/v6/plan?fromPlace=${LA},${LNG}`);
    };
    for (const r of [opcao(35), status(500), status(429), () => new Response('<html>'), erroDoFetch]) {
      responder = r;
      await env.DB.prepare('DELETE FROM trecho').run();
      await pedir(c.criador, c.viagem, c.a, c.b);
    }
    expect(log.join('\n')).not.toMatch(/segredo-do-fetch|12\.3|45\.6|fromPlace|transitous\.falso/);
  });
});
