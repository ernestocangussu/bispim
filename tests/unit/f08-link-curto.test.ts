import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cenario,
  COM_LINK_OBRIGATORIO,
  criarReserva,
  editarReserva,
  exigir,
  linkDoLugar,
  lista,
  nadaMuda,
  pessoa,
  reservaValida,
  semSessao,
  tirar,
  V,
  type Cenario,
} from './f03-apoio';
import type { Pessoa } from './f14-apoio';

// F08, PR 2, pela API: POST /api/maps/link-longo (C11 a C16) e a gravação do lugar da busca (C12, C17, C18).
// Funções puras: tests/scripts/f08-rota-maps.test.ts; tela: tests/e2e/f08-link-curto*.spec.ts.
// O encurtador falso é um espião no fetch do isolado (o Worker roda no mesmo), no endereço de ENCURTADOR_MAPS_URL
// (vitest.config.ts). Pedido a qualquer outro endereço é anotado e recusado: nada sai para o Google. Lugares públicos.

vi.setConfig({ testTimeout: 60_000 });
afterEach(() => void vi.restoreAllMocks());

const FALSO = 'http://encurtador.falso.test';
const RASTREIO = 'entry=gps&shh=CAE&lucs=,12345678&g_ep=CAISFALSO&skid=falso-123&g_st=iw';
const TORRE = 'Torre de Belém, Av. Brasília, 1400-038 Lisboa, Portugal';
const daBusca = (texto: string, resto = '&ftid=0x1:0x2') =>
  `https://maps.google.com/?q=${encodeURIComponent(texto).replaceAll('%20', '+')}${resto}`;
const LUGAR = daBusca(TORRE);
const PINO = { lat: 38.6915837, lng: -9.2159774 };
const LINK_PINO = `https://maps.google.com/?q=${PINO.lat},${PINO.lng}`;
const CURTO = 'https://maps.app.goo.gl/AbCdEf123';

interface Pedido {
  url: URL;
  metodo: string;
  redirect: string | undefined;
  cabecalhos: Headers;
}
/** `responder` recebe o AbortSignal do pedido (null se o app não mandar um). */
function encurtador(responder: (sinal: AbortSignal | null) => Response | Promise<Response>) {
  const pedidos: Pedido[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada, init) => {
    const req = entrada instanceof Request ? entrada : null;
    const url = new URL(req ? req.url : String(entrada));
    pedidos.push({
      url,
      metodo: init?.method ?? req?.method ?? 'GET',
      redirect: init?.redirect ?? req?.redirect,
      cabecalhos: new Headers(init?.headers ?? req?.headers),
    });
    if (url.origin !== FALSO) throw new Error(`pedido para fora: ${url.origin}`);
    return responder(init?.signal ?? req?.signal ?? null);
  });
  return pedidos;
}
const redirecionar = (location: string | null, status = 302) =>
  new Response(null, { status, headers: location === null ? {} : { location } });

const ler = (p: Pessoa, corpo: unknown, cabecalhos: Record<string, string | null> = {}) =>
  p.pedir('POST', '/api/maps/link-longo', corpo, { ...(p.id ? { 'X-Conta': p.id } : {}), ...cabecalhos });

describe('POST /api/maps/link-longo: link lido', () => {
  it('C11/C12/C16: um pedido só, sem seguir o salto e sem nada da pessoa; devolve o link limpo e não grava nada', async () => {
    const ana = await pessoa('Ana');
    for (const [location, parametros] of [
      [
        `${LUGAR}&${RASTREIO}`,
        [
          ['q', TORRE],
          ['ftid', '0x1:0x2'],
        ],
      ],
      [`${LINK_PINO}&${RASTREIO}`, [['q', `${PINO.lat},${PINO.lng}`]]],
      [
        `https://maps.google.com/?daddr=Madrid,+Spain&saddr=Porto,+Portugal&dirflg=r&${RASTREIO}`,
        [
          ['saddr', 'Porto, Portugal'],
          ['daddr', 'Madrid, Spain'],
        ],
      ],
    ] as const) {
      const pedidos = encurtador(() => redirecionar(location));
      const r = await nadaMuda(() => ler(ana, { link: CURTO }), location);
      exigir(r, 200, undefined, location);
      expect(Object.keys(r.json!)).toEqual(['link']);
      const link = new URL(r.json!.link as string);
      expect([link.protocol, link.host]).toEqual(['https:', 'maps.google.com']);
      expect([...link.searchParams]).toEqual(parametros);
      expect(pedidos).toHaveLength(1);
      expect(pedidos[0]).toMatchObject({ metodo: 'GET', redirect: 'manual' });
      expect(pedidos[0]!.url.pathname).toBe('/AbCdEf123');
      for (const h of ['cookie', 'x-conta', 'cf-connecting-ip', 'origin', 'referer'])
        expect(pedidos[0]!.cabecalhos.has(h), h).toBe(false);
      vi.restoreAllMocks();
    }
  });

  it('C11: goo.gl/maps também é seguido; espaços e quebra de linha em volta são aparados', async () => {
    const ana = await pessoa('Ana');
    const pedidos = encurtador(() => redirecionar(LUGAR));
    exigir(await ler(ana, { link: 'https://goo.gl/maps/AbCdEf123' }), 200);
    exigir(await ler(ana, { link: ` \n${CURTO}\r\n ` }), 200);
    expect(pedidos.map((p) => p.url.pathname)).toEqual(['/maps/AbCdEf123', '/AbCdEf123']);
  });

  it('Interface: 301, 302, 303, 307 e 308 servem; o corpo da resposta não é lido', async () => {
    const ana = await pessoa('Ana');
    for (const status of [301, 302, 303, 307, 308]) {
      let lido = 0;
      encurtador(() => {
        const corpo = new ReadableStream(
          {
            pull(c) {
              lido++;
              c.enqueue(new TextEncoder().encode('<html>'));
              c.close();
            },
          },
          { highWaterMark: 0 },
        );
        return new Response(corpo, { status, headers: { location: LUGAR } });
      });
      exigir(await ler(ana, { link: CURTO }), 200, undefined, String(status));
      expect(lido, `corpo lido com ${status}`).toBe(0);
      vi.restoreAllMocks();
    }
  });

  it('Borda: ex-membro: a rota só pede sessão', async () => {
    const c = await cenario();
    await tirar(c);
    encurtador(() => redirecionar(LUGAR));
    exigir(await ler(c.ex, { link: CURTO }), 200);
  });
});

describe('C13: sem link → 503 link_curto_indisponivel, nada gravado', () => {
  it('C13: 200, 4xx, 5xx, outros 3xx, erro de rede, Location ausente ou recusado; um pedido só em cada', async () => {
    const ana = await pessoa('Ana');
    const casos: [string, () => Response][] = [
      // Com Location válido: o código é que recusa.
      ...[200, 300, 304, 400, 404, 410, 429, 500, 503].map((s): [string, () => Response] => [
        `status ${s}`,
        () => redirecionar(LUGAR, s),
      ]),
      ['sem Location', () => redirecionar(null)],
      ['Location vazio', () => redirecionar('')],
      ['Location de outro site', () => redirecionar('https://exemplo.test/?q=Torre&ftid=0x1:0x2')],
      ['Location de consentimento', () => redirecionar(`https://consent.google.com/m?continue=${LUGAR}`)],
      ['Location em http', () => redirecionar(LUGAR.replace('https:', 'http:'))],
      ['Location que não é endereço', () => redirecionar('torre')],
      ['Location com mais de 2.048', () => redirecionar(`${LUGAR}&g_ep=${'x'.repeat(2048)}`)],
      [
        'erro de rede',
        () => {
          throw new TypeError('Network connection lost.');
        },
      ],
    ];
    for (const [nome, responder] of casos) {
      const pedidos = encurtador(responder);
      const r = await nadaMuda(() => ler(ana, { link: CURTO }), nome);
      exigir(r, 503, 'link_curto_indisponivel', nome);
      expect(pedidos, nome).toHaveLength(1);
      vi.restoreAllMocks();
    }
  });

  it('C13: sem resposta em 5 s → 503; uma resposta de 3 s ainda serve', async () => {
    const ana = await pessoa('Ana');
    const demorar = (ms: number) =>
      encurtador(
        (sinal) =>
          new Promise<Response>((ok, falha) => {
            const t = setTimeout(() => ok(redirecionar(LUGAR)), ms);
            sinal?.addEventListener('abort', () => {
              clearTimeout(t);
              falha(sinal.reason as Error);
            });
          }),
      );
    demorar(3_000);
    exigir(await ler(ana, { link: CURTO }), 200);
    vi.restoreAllMocks();
    demorar(9_000);
    const inicio = Date.now();
    exigir(await ler(ana, { link: CURTO }), 503, 'link_curto_indisponivel');
    const ms = Date.now() - inicio;
    expect(ms).toBeGreaterThan(4_500);
    expect(ms).toBeLessThan(7_500);
  });
});

describe('C15: recusas, sem pedido nenhum para fora', () => {
  it('C15: sem sessão → 401 sem_sessao; conta trocada → 409; outra origem → 403', async () => {
    const ana = await pessoa('Ana');
    const pedidos = encurtador(() => redirecionar(LUGAR));
    exigir(await ler(semSessao(), { link: CURTO }), 401, 'sem_sessao');
    exigir(await ler(ana, { link: CURTO }, { 'X-Conta': null }), 409, 'conta_mudou');
    exigir(await ler(ana, { link: CURTO }, { 'X-Conta': 'outra' }), 409, 'conta_mudou');
    exigir(await ler(ana, { link: CURTO }, { Origin: 'https://exemplo.test' }), 403);
    expect(pedidos).toEqual([]);
    // Controle: o mesmo pedido, completo, chega ao encurtador.
    exigir(await ler(ana, { link: CURTO }), 200);
    expect(pedidos).toHaveLength(1);
  });

  it('C15: endereço que não é maps.app.goo.gl nem goo.gl/maps → 400 link_invalido', async () => {
    const ana = await pessoa('Ana');
    const pedidos = encurtador(() => redirecionar(LUGAR));
    for (const link of [
      'https://goo.gl/outra-coisa',
      'https://goo.gl/mapsoutra/AbC',
      'https://goo.gl/maps/../outra-coisa',
      'https://goo.gl/maps/%2e%2e/outra-coisa',
      'http://maps.app.goo.gl/AbCdEf123',
      'http://goo.gl/maps/AbCdEf123',
      'https://exemplo.test/maps.app.goo.gl/AbC',
      'https://exemplo.test/https://maps.app.goo.gl/AbC',
      'https://maps.app.goo.gl.exemplo.test/AbC',
      'https://maps.app.goo.gl@exemplo.test/AbC',
      'https://exemplo.test/?u=https://maps.app.goo.gl/AbC',
      'https://exemplo.test/#https://maps.app.goo.gl/AbC',
      'https://app.goo.gl/AbC',
      'maps.app.goo.gl/AbC',
      LUGAR,
      FALSO,
      'torre de belém',
      '',
      CURTO.padEnd(2049, 'x'),
    ])
      exigir(await ler(ana, { link }), 400, 'link_invalido', link.slice(0, 80));
    expect(pedidos).toEqual([]);
  });

  it('Interface: corpo fora do formato → 400 corpo_invalido', async () => {
    const ana = await pessoa('Ana');
    const pedidos = encurtador(() => redirecionar(LUGAR));
    for (const corpo of [{}, { link: 12 }, { link: null }, { link: [CURTO] }, [], '{', 'null'])
      exigir(await ler(ana, corpo), 400, 'corpo_invalido', JSON.stringify(corpo));
    expect(pedidos).toEqual([]);
  });
});

// ---------- Gravação ----------
const criar = (c: Cenario, extra: Record<string, unknown>) =>
  c.autor.pedir('POST', `${V(c.viagem)}/reservas`, reservaValida(extra));
const editar = (c: Cenario, id: string, corpo: Record<string, unknown>) => editarReserva(c.autor, c.viagem, id, corpo);
const noBanco = (id: string) =>
  env.DB.prepare('SELECT maps_link, maps_lugar, lat, lng FROM reserva WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();
const item = async (c: Cenario, id: string) => (await lista(c.outro, c.viagem)).find((r) => r.id === id)!;
const COM_LUGAR = { maps_link: LUGAR, maps_lugar: TORRE, lat: null, lng: null };
const COM_PINO = { maps_link: LINK_PINO, maps_lugar: null, ...PINO };
const VAZIO = { maps_link: null, maps_lugar: null, lat: null, lng: null };

describe('C11, C12, C17: gravar a reserva', () => {
  it('Interface: maps_lugar (text), nula', async () => {
    const { results } = await env.DB.prepare(
      `SELECT lower(type) AS tipo, "notnull" AS obrigatoria FROM pragma_table_info('reserva') WHERE name = 'maps_lugar'`,
    ).all();
    expect(results).toEqual([{ tipo: 'text', obrigatoria: 0 }]);
  });

  it('C12/C11: lugar da busca grava maps_lugar, sem lat e lng, em todo tipo que usa link; pino solto grava o ponto; sem pedido para fora', async () => {
    const c = await cenario();
    const pedidos = encurtador(() => redirecionar(LUGAR));
    for (const tipo of [...COM_LINK_OBRIGATORIO, 'outro']) {
      const id = await criarReserva(c.autor, c.viagem, { tipo, mapsLink: LUGAR });
      expect(await noBanco(id), tipo).toEqual(COM_LUGAR);
      expect(await item(c, id), tipo).toMatchObject({ mapsLink: LUGAR, lugarMaps: TORRE, ponto: null });
    }
    const pino = await criarReserva(c.autor, c.viagem, { tipo: 'evento', mapsLink: LINK_PINO });
    expect(await noBanco(pino)).toEqual(COM_PINO);
    expect(await item(c, pino)).toMatchObject({ mapsLink: LINK_PINO, lugarMaps: null, ponto: PINO });
    expect(pedidos).toEqual([]);
  });

  it('Borda: nome com vírgula, & e acentos, e q com 300 caracteres, chegam inteiros ao GET', async () => {
    const c = await cenario();
    for (const lugar of ['Café, Bar & Co, Rua São João #10, Lisboa', `Torre, ${'ã'.repeat(293)}`]) {
      const id = await criarReserva(c.autor, c.viagem, { tipo: 'restaurante', mapsLink: daBusca(lugar) });
      expect(await item(c, id)).toMatchObject({ lugarMaps: lugar, ponto: null });
    }
  });

  it('C17 e link curto enviado direto: recusados ao criar e ao editar, nada gravado, sem pedido para fora', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LUGAR });
    const pedidos = encurtador(() => redirecionar(LUGAR));
    for (const [mapsLink, erro] of [
      [CURTO, 'link_curto'],
      ['https://goo.gl/maps/AbCdEf123', 'link_curto'],
      [` ${CURTO}\n`, 'link_curto'],
      [daBusca('pizza', ''), 'link_sem_lugar'],
      ['https://maps.google.com/?ftid=0x1:0x2', 'link_sem_lugar'],
    ] as const) {
      const novo = () => criar(c, { tipo: 'atracao', mapsLink });
      exigir(await nadaMuda(novo, mapsLink), 400, erro, mapsLink);
      exigir(await nadaMuda(() => editar(c, id, { mapsLink }), mapsLink), 400, erro, `PATCH ${mapsLink}`);
    }
    expect(pedidos).toEqual([]);
  });

  it('C12: lugarMaps enviado pelo navegador → corpo_invalido, nada gravado (como ponto, lat e lng no PR 1)', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LUGAR });
    const novo = () => criar(c, { tipo: 'hospedagem', mapsLink: LUGAR, lugarMaps: 'Outro' });
    exigir(await nadaMuda(novo), 400, 'corpo_invalido');
    exigir(await nadaMuda(() => editar(c, id, { lugarMaps: 'Outro' })), 400, 'corpo_invalido');
  });
});

describe('C18: maps_lugar, lat e lng mudam juntos', () => {
  it('C18: lugar da busca ↔ pino (solto e da barra); mudar outro campo ou trocar entre tipos com link mantém', async () => {
    const c = await cenario();
    const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LUGAR });
    exigir(await editar(c, id, { titulo: 'Outro nome', tipo: 'evento' }), 200);
    expect(await noBanco(id)).toEqual(COM_LUGAR);
    exigir(await editar(c, id, { mapsLink: LINK_PINO }), 200);
    expect(await noBanco(id)).toEqual(COM_PINO);
    exigir(await editar(c, id, { mapsLink: LUGAR }), 200);
    expect(await noBanco(id)).toEqual(COM_LUGAR);
    const barra = linkDoLugar('Museu do Farol', 12.3456, -45.6789);
    exigir(await editar(c, id, { mapsLink: barra }), 200);
    expect(await noBanco(id)).toEqual({ maps_link: barra, maps_lugar: null, lat: 12.3456, lng: -45.6789 });
  });

  it('C18: tipo que não usa link, ou link apagado em "outro" → os três apagados', async () => {
    const c = await cenario();
    for (const tipo of ['voo', 'trem', 'onibus', 'traslado']) {
      const id = await criarReserva(c.autor, c.viagem, { tipo: 'hospedagem', mapsLink: LUGAR });
      exigir(await editar(c, id, { tipo }), 200, undefined, tipo);
      expect(await noBanco(id), tipo).toEqual(VAZIO);
      expect(await item(c, id), tipo).toMatchObject({ mapsLink: null, lugarMaps: null, ponto: null });
    }
    const outro = await criarReserva(c.autor, c.viagem, { tipo: 'outro', mapsLink: LUGAR });
    exigir(await editar(c, outro, { mapsLink: null }), 200);
    expect(await noBanco(outro)).toEqual(VAZIO);
  });
});
