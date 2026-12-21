import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localParaUtc } from '../../src/shared/reserva';
import { normalizarNumeroDoVoo } from '../../src/shared/transporte';
import { lerRespostaDoVoo } from '../../src/worker/voos';
import * as EX from '../e2e/aerodatabox-exemplos';
import { pessoa, semSessao, type Env } from './f03-apoio';
import type { Pessoa } from './f14-apoio';
import { DIA_MS } from './helpers';

// F17, PR 2, sem tela: normalizarNumeroDoVoo, lerRespostaDoVoo (src/worker/voos.ts), GET /api/voos, voo_busca e
// voo_cota (C8, C11, C12, C14, C16 e as recusas 400/404/503). Telas: tests/e2e/f17-busca-voo*.spec.ts.
// O servidor falso é um espião no fetch do isolado (o Worker roda no mesmo), filtrando pelo host de AERODATABOX_URL
// (vitest.config.ts). As respostas de exemplo são as do servidor falso de tela (tests/e2e/aerodatabox-exemplos.ts).

vi.setConfig({ testTimeout: 60_000 });

const HOST_FALSO = 'aerodatabox.falso.test';
const CHAVE = 'chave-falsa-aerodatabox-vitest';
const LIMITE_MES = Number((env as unknown as { VOO_BUSCAS_MES: number }).VOO_BUSCAS_MES);

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// ---------- Relógio ----------
/** Relógio do teste (só o Date; os timers continuam de verdade). */
const relogio = (iso: string) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) });
  return Date.now();
};
const dataUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// ---------- Servidor falso ----------
interface RespostaFalsa {
  status?: number;
  corpo?: unknown;
  /** Responde só depois disso (respeita o AbortSignal do pedido). */
  demoraMs?: number;
  /** O fetch é rejeitado com este erro (rede). */
  erro?: Error;
}
interface PedidoFalso {
  url: URL;
  cabecalhos: Headers;
}
function servidorFalso(responder: (url: URL) => RespostaFalsa = () => ({ corpo: EX.UM_TRECHO })) {
  const pedidos: PedidoFalso[] = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada, init) => {
    const req = new Request(entrada as RequestInfo, init);
    const url = new URL(req.url);
    if (url.host !== HOST_FALSO) return real(entrada as RequestInfo, init);
    pedidos.push({ url, cabecalhos: req.headers });
    const r = responder(url);
    if (r.erro) throw r.erro;
    const resposta = () =>
      new Response(r.corpo === undefined ? null : JSON.stringify(r.corpo), {
        status: r.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    if (!r.demoraMs) return resposta();
    const sinal = init?.signal ?? (entrada instanceof Request ? entrada.signal : undefined);
    return new Promise<Response>((ok, falha) => {
      const t = setTimeout(() => ok(resposta()), r.demoraMs);
      sinal?.addEventListener('abort', () => {
        clearTimeout(t);
        falha(sinal.reason ?? new DOMException('abortado', 'AbortError'));
      });
    });
  });
  return { pedidos, de: (numero: string) => pedidos.filter((p) => p.url.pathname.includes(`/${numero}/`)).length };
}

// ---------- Pedidos ----------
let seq = 0;
/** Número de voo válido e único (a guarda é por número e data; os testes não se cruzam). */
const numeroNovo = () => `QX${String(++seq).padStart(4, '0')}`;
const buscar = (p: Pessoa, numero: string | null, data: string | null) => {
  const q = new URLSearchParams();
  if (numero !== null) q.set('numero', numero);
  if (data !== null) q.set('data', data);
  return p.pedir('GET', `/api/voos?${q}`, undefined, p.id ? { 'X-Conta': p.id } : {});
};
/** Busca por uma pessoa nova: laços com mais de 10 buscas não esbarram no limite de 10 por minuto (C14). */
const buscarNovo = async (numero: string | null, data: string | null, e: Env = env) =>
  buscar(await pessoa('Ana', e), numero, data);
const envSem = (chave: string): Env => {
  const e = { ...env } as Record<string, unknown>;
  delete e[chave];
  return e as unknown as Env;
};

// ---------- Banco ----------
interface LinhaGuarda {
  chave: string;
  resultado: string;
  expira_em: number;
}
const guarda = async () =>
  (await env.DB.prepare('SELECT chave, resultado, expira_em FROM voo_busca ORDER BY chave').all<LinhaGuarda>()).results;
const linhaGuarda = async (chave: string) => (await guarda()).find((l) => l.chave === chave);
const usadas = async (mes: string) =>
  (await env.DB.prepare('SELECT usadas FROM voo_cota WHERE mes = ?').bind(mes).first<{ usadas: number }>())?.usadas;
const fixarCota = (mes: string, n: number) =>
  env.DB.prepare(
    'INSERT INTO voo_cota (mes, usadas) VALUES (?, ?) ON CONFLICT (mes) DO UPDATE SET usadas = excluded.usadas',
  )
    .bind(mes, n)
    .run();
const apagarCota = (mes: string) => env.DB.prepare('DELETE FROM voo_cota WHERE mes = ?').bind(mes).run();

/** Campos que podem existir no JSON da guarda (só os de VooEncontrado e PontaDoVoo; `voos` se vier embrulhado). */
const CAMPOS_GUARDA = new Set([
  'voos',
  'numero',
  'companhia',
  'partida',
  'chegada',
  'iata',
  'aeroporto',
  'cidade',
  'fuso',
  'local',
]);
function chavesDe(v: unknown, saida = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => chavesDe(x, saida));
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      saida.add(k);
      chavesDe(x, saida);
    }
  return saida;
}

// ---------- Esperados ----------
const PONTA_GRU = {
  iata: 'GRU',
  aeroporto: 'São Paulo Guarulhos',
  cidade: 'São Paulo',
  fuso: 'America/Sao_Paulo',
  local: '2027-03-10T22:00',
};
const PONTA_LHR = {
  iata: 'LHR',
  aeroporto: 'Londres Heathrow',
  cidade: 'Londres',
  fuso: 'Europe/London',
  local: '2027-03-11T13:40',
};
const VOO_AB = { numero: 'AB 1234', companhia: 'Linhas Exemplo', partida: PONTA_GRU, chegada: PONTA_LHR };

// =====================================================================================================================
describe('C8: normalizarNumeroDoVoo (exemplos da spec)', () => {
  it('C8: ab 1234 → AB1234, TP-1 → TP1, G31234 → G31234; 3 letras com letra final; o resto → null', () => {
    const casos: [string, string | null][] = [
      ['ab 1234', 'AB1234'],
      ['TP-1', 'TP1'],
      ['G31234', 'G31234'],
      ['tap 1234a', 'TAP1234A'],
      ['a-b-1', 'AB1'],
      ['ab 12345', null],
      ['12 34', null],
      ['AB', null],
      ['AB12AB', null],
      ['ÁB1234', null],
    ];
    for (const [entrada, esperado] of casos) expect(normalizarNumeroDoVoo(entrada), entrada).toBe(esperado);
  });
});

// =====================================================================================================================
describe('C8: lerRespostaDoVoo (respostas de exemplo do servidor falso)', () => {
  it('C8: um trecho → um VooEncontrado com aeroportos, cidades, fusos e `local` em AAAA-MM-DDTHH:MM', () => {
    expect(lerRespostaDoVoo(EX.UM_TRECHO)).toEqual([VOO_AB]);
  });

  it('C8: o `local` lido confere com o `utc` pelo localParaUtc da F03', () => {
    const [v] = lerRespostaDoVoo(EX.UM_TRECHO);
    expect(localParaUtc(v!.partida.local!, v!.partida.fuso!)).toBe(Date.UTC(2027, 2, 11, 1, 0));
    expect(localParaUtc(v!.chegada!.local!, v!.chegada!.fuso!)).toBe(Date.UTC(2027, 2, 11, 13, 40));
  });

  it('C8: dois trechos → dois itens, na ordem da API', () => {
    const LIS = { iata: 'LIS', aeroporto: 'Lisboa Humberto Delgado', cidade: 'Lisboa', fuso: 'Europe/Lisbon' };
    expect(lerRespostaDoVoo(EX.DOIS_TRECHOS)).toEqual([
      {
        numero: 'CD 5678',
        companhia: 'Linhas Exemplo',
        partida: PONTA_GRU,
        chegada: { ...LIS, local: '2027-03-11T12:00' },
      },
      {
        numero: 'CD 5678',
        companhia: 'Linhas Exemplo',
        partida: { ...LIS, local: '2027-03-11T14:00' },
        chegada: { ...PONTA_LHR, local: '2027-03-11T16:40' },
      },
    ]);
  });

  it('C8: sem chegada → chegada null', () => {
    expect(lerRespostaDoVoo(EX.SEM_CHEGADA)).toEqual([{ ...VOO_AB, chegada: null }]);
  });

  it('C8: fuso que o Intl não aceita → fuso null (e o `local`, sem como conferir, null)', () => {
    expect(lerRespostaDoVoo(EX.FUSO_INVALIDO)).toEqual([
      { ...VOO_AB, partida: { ...PONTA_GRU, fuso: null, local: null } },
    ]);
  });

  it('C8: `local` que não bate com o `utc` → local null; o resto do trecho fica', () => {
    expect(lerRespostaDoVoo(EX.LOCAL_NAO_BATE)).toEqual([{ ...VOO_AB, partida: { ...PONTA_GRU, local: null } }]);
  });

  it('C8: falta o `utc` ou o `local` → local null', () => {
    expect(lerRespostaDoVoo(EX.SEM_UTC_OU_LOCAL)).toEqual([
      { ...VOO_AB, partida: { ...PONTA_GRU, local: null }, chegada: { ...PONTA_LHR, local: null } },
    ]);
  });

  it('C8: formato estranho → lista vazia, sem erro', () => {
    for (const json of EX.FORMATO_ESTRANHO) expect(lerRespostaDoVoo(json), JSON.stringify(json)).toEqual([]);
  });

  it('Interface: um item por trecho com aeroporto de partida (os sem partida saem), na ordem da API', () => {
    expect(lerRespostaDoVoo(EX.SEM_PARTIDA_E_VALIDO)).toEqual([VOO_AB]);
    expect(lerRespostaDoVoo(EX.SO_SEM_PARTIDA)).toEqual([]);
  });

  it('Interface: aeroporto sem sigla nem cidade e voo sem companhia → null nesses campos', () => {
    expect(lerRespostaDoVoo(EX.DADOS_FALTANDO)).toEqual([
      {
        ...VOO_AB,
        companhia: null,
        partida: { ...PONTA_GRU, iata: null, aeroporto: 'Aeródromo Sem Sigla', cidade: null },
      },
    ]);
  });

  it('Borda: Pacífico, chegada no dia anterior pelo relógio local: os dois `local` vêm como programados', () => {
    expect(lerRespostaDoVoo(EX.PACIFICO)).toEqual([
      {
        numero: 'NZ 8',
        companhia: 'Linhas Exemplo',
        partida: {
          iata: 'AKL',
          aeroporto: 'Auckland',
          cidade: 'Auckland',
          fuso: 'Pacific/Auckland',
          local: '2027-03-11T00:30',
        },
        chegada: {
          iata: 'HNL',
          aeroporto: 'Honolulu',
          cidade: 'Honolulu',
          fuso: 'Pacific/Honolulu',
          local: '2027-03-10T10:30',
        },
      },
    ]);
  });

  it('Borda: horário de verão em Londres no dia do voo: `local` programado, conferido pelo `utc`', () => {
    const [v] = lerRespostaDoVoo(EX.HORARIO_DE_VERAO);
    expect(v!.partida).toMatchObject({ iata: 'LHR', fuso: 'Europe/London', local: '2027-03-30T10:00' });
    expect(v!.chegada).toMatchObject({ iata: 'GRU', fuso: 'America/Sao_Paulo', local: '2027-03-30T18:30' });
  });

  it('Interface (formato não conferido na spec): `local`/`utc` em ISO com "T" também são lidos', () => {
    expect(lerRespostaDoVoo(EX.UM_TRECHO_ISO)).toEqual([VOO_AB]);
  });
});

// =====================================================================================================================
describe('API: GET /api/voos, resposta 200', () => {
  it('Interface: 200 {voos, fonte: "aerodatabox"} com a leitura da resposta; o pedido à API leva número normalizado, data, consulta e cabeçalhos da spec', async () => {
    const agora = relogio('2027-03-05T12:00:00Z');
    const falso = servidorFalso();
    const ana = await pessoa('Ana');
    const r = await buscar(ana, 'ab 1234', '2027-03-10');
    expect(r.status, r.texto).toBe(200);
    expect(r.json).toEqual({ voos: [VOO_AB], fonte: 'aerodatabox' });
    expect(falso.pedidos).toHaveLength(1);
    const { url, cabecalhos } = falso.pedidos[0]!;
    expect(`${url.protocol}//${url.host}`).toBe(env.AERODATABOX_URL);
    expect(url.pathname).toBe('/flights/number/AB1234/2027-03-10');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      dateLocalRole: 'Departure',
      withAircraftImage: 'false',
      withLocation: 'false',
    });
    expect(cabecalhos.get('X-RapidAPI-Key')).toBe(CHAVE);
    expect(cabecalhos.get('X-RapidAPI-Host')).toBeTruthy();
    expect(dataUtc(agora)).toBe('2027-03-05');
  });

  it('Borda: estranho (sem nenhuma viagem) também busca: a rota só pede sessão', async () => {
    relogio('2027-03-05T12:00:00Z');
    servidorFalso();
    const estranho = await pessoa('Estranho');
    const r = await buscar(estranho, numeroNovo(), '2027-03-10');
    expect(r.status, r.texto).toBe(200);
  });
});

// =====================================================================================================================
describe('Borda: codeshare (P218), a resposta e a guarda trazem o número buscado', () => {
  it('Borda: busca "LA 3000", a API devolve o voo com `number` "JJ 3000" (IsCodeshared) → a resposta e a guarda trazem LA 3000, nunca JJ 3000; o resto do trecho é o da API', async () => {
    relogio('2027-03-05T12:00:00Z');
    const falso = servidorFalso((url) => ({ corpo: url.pathname.includes('/LA3000/') ? EX.CODESHARE : [] }));
    const ana = await pessoa('Ana');
    const r = await buscar(ana, 'LA 3000', '2027-03-10');
    expect(r.status, r.texto).toBe(200);
    const { voos, fonte } = r.json as { voos: { numero: string }[]; fonte: string };
    expect(fonte).toBe('aerodatabox');
    expect(voos).toHaveLength(1);
    expect(normalizarNumeroDoVoo(voos[0]!.numero), `número na resposta: ${voos[0]!.numero}`).toBe('LA3000');
    expect(voos[0]).toEqual({ ...VOO_AB, numero: voos[0]!.numero });
    expect(r.texto).not.toContain('JJ');
    expect(falso.de('LA3000')).toBe(1);

    // O que fica gravado na guarda também é o número buscado; a 2.ª busca (escrita de outro jeito) vem da guarda.
    const linha = await linhaGuarda('LA3000|2027-03-10');
    expect(linha, 'linha da guarda').toBeDefined();
    expect(linha!.resultado).not.toContain('JJ');
    const deNovo = await buscar(await pessoa('Bia'), 'la-3000', '2027-03-10');
    expect(deNovo.status, deNovo.texto).toBe(200);
    const [v2] = (deNovo.json as { voos: { numero: string }[] }).voos;
    expect(normalizarNumeroDoVoo(v2!.numero)).toBe('LA3000');
    expect(deNovo.texto).not.toContain('JJ');
    expect(falso.de('LA3000'), 'a 2.ª busca responde da guarda').toBe(1);
  });

  it('Borda: mesmo sem a marca de codeshare (IsOperator), `number` diferente do buscado → a resposta traz o número buscado', async () => {
    relogio('2027-03-05T12:00:00Z');
    servidorFalso(); // responde UM_TRECHO (number "AB 1234", IsOperator) para qualquer número
    const numero = numeroNovo();
    const r = await buscarNovo(numero.toLowerCase(), '2027-03-10');
    expect(r.status, r.texto).toBe(200);
    const [v] = (r.json as { voos: { numero: string }[] }).voos;
    expect(normalizarNumeroDoVoo(v!.numero), `número na resposta: ${v!.numero}`).toBe(numero);
    expect(r.texto).not.toContain('AB 1234');
  });

  it('Borda: dois trechos com número diferente do buscado → todos os itens trazem o número buscado', async () => {
    relogio('2027-03-05T12:00:00Z');
    servidorFalso(() => ({ corpo: EX.DOIS_TRECHOS }));
    const numero = numeroNovo();
    const r = await buscarNovo(numero, '2027-03-10');
    expect(r.status, r.texto).toBe(200);
    const voos = (r.json as { voos: { numero: string }[] }).voos;
    expect(voos.map((v) => normalizarNumeroDoVoo(v.numero))).toEqual([numero, numero]);
  });
});

describe('API: recusas 400', () => {
  it('Interface: número que normalizarNumeroDoVoo recusa (ou ausente) → 400 numero_invalido, sem pedido à API', async () => {
    relogio('2027-03-05T12:00:00Z');
    const falso = servidorFalso();
    for (const numero of ['LA', 'ABCD1234', 'AB12345', '', '   ', 'AB/1234', null]) {
      const r = await buscarNovo(numero, '2027-03-10');
      expect(r.status, `${numero}: ${r.texto}`).toBe(400);
      expect(r.json, String(numero)).toEqual({ erro: 'numero_invalido' });
    }
    expect(falso.pedidos).toHaveLength(0);
  });

  it('Interface/Borda: data de ontem até hoje + 365 dias pelo UTC; fora disso ou malformada → 400 data_invalida, sem pedido', async () => {
    // 05/03/2027 02:00 UTC: em São Paulo ainda é 04/03. Hoje pelo UTC = 05/03.
    const agora = relogio('2027-03-05T02:00:00Z');
    const hoje = Date.UTC(2027, 2, 5);
    expect(dataUtc(agora)).toBe('2027-03-05');
    const falso = servidorFalso();
    const ruins = [
      dataUtc(hoje - 2 * DIA_MS), // anteontem
      dataUtc(hoje + 366 * DIA_MS), // hoje + 366
      '10/03/2027',
      '2027-3-10',
      '2027-02-30',
      '2027-13-01',
      '2027-03-10T00:00',
      ' 2027-03-10',
      'amanhã',
      '',
      null,
    ];
    for (const data of ruins) {
      const r = await buscarNovo(numeroNovo(), data);
      expect(r.status, `${data}: ${r.texto}`).toBe(400);
      expect(r.json, String(data)).toEqual({ erro: 'data_invalida' });
    }
    expect(falso.pedidos).toHaveLength(0);
    for (const data of [dataUtc(hoje - DIA_MS), dataUtc(hoje), dataUtc(hoje + 365 * DIA_MS)]) {
      const r = await buscarNovo(numeroNovo(), data);
      expect(r.status, `${data}: ${r.texto}`).toBe(200);
    }
    expect(falso.pedidos.map((p) => p.url.pathname.split('/').at(-1))).toEqual([
      '2027-03-04',
      '2027-03-05',
      '2028-03-04',
    ]);
  });
});

// =====================================================================================================================
describe('API: 404 voo_nao_encontrado', () => {
  it('Interface: a API responde lista vazia, ou só trechos sem aeroporto de partida → 404 voo_nao_encontrado; o 404 entra na guarda', async () => {
    relogio('2027-03-05T12:00:00Z');
    const vazios: Record<string, unknown> = {};
    const falso = servidorFalso((url) => ({ corpo: vazios[url.pathname.split('/')[3]!] }));
    const ana = await pessoa('Ana');
    for (const corpo of [[], EX.SO_SEM_PARTIDA]) {
      const numero = numeroNovo();
      vazios[numero] = corpo;
      const r = await buscar(ana, numero, '2027-03-10');
      expect(r.status, r.texto).toBe(404);
      expect(r.json).toEqual({ erro: 'voo_nao_encontrado' });
      expect(await linhaGuarda(`${numero}|2027-03-10`), 'guarda do 404').toBeDefined();
      const deNovo = await buscar(ana, numero, '2027-03-10');
      expect(deNovo.status).toBe(404);
      expect(falso.de(numero), 'segunda busca responde da guarda').toBe(1);
    }
  });
});

// =====================================================================================================================
describe('C13 (API): 503 busca_indisponivel', () => {
  it('C13: sem chave → 503 busca_indisponivel, sem pedido à API', async () => {
    relogio('2027-03-05T12:00:00Z');
    const falso = servidorFalso();
    const ana = await pessoa('Ana', envSem('AERODATABOX_KEY'));
    const r = await buscar(ana, numeroNovo(), '2027-03-10');
    expect(r.status, r.texto).toBe(503);
    expect(r.json).toEqual({ erro: 'busca_indisponivel' });
    expect(falso.pedidos).toHaveLength(0);
  });

  it('C13: a API recusa (429, 401, 403), erro 5xx ou falha de rede → 503 busca_indisponivel; erro não entra na guarda', async () => {
    relogio('2027-03-05T12:00:00Z');
    const casos: Record<string, RespostaFalsa> = {};
    const falso = servidorFalso((url) => casos[url.pathname.split('/')[3]!]!);
    const lista: [string, RespostaFalsa][] = [
      ['429', { status: 429, corpo: { message: 'Too many requests' } }],
      ['401', { status: 401, corpo: { message: 'Invalid API key' } }],
      ['403', { status: 403, corpo: { message: 'You are not subscribed to this API.' } }],
      ['500', { status: 500, corpo: { message: 'Internal error' } }],
      ['502', { status: 502 }],
      ['503', { status: 503, corpo: 'indisponível' }],
      ['rede', { erro: new TypeError('Network connection lost.') }],
    ];
    for (const [rotulo, resp] of lista) {
      const numero = numeroNovo();
      casos[numero] = resp;
      const r = await buscarNovo(numero, '2027-03-10');
      expect(r.status, `${rotulo}: ${r.texto}`).toBe(503);
      expect(r.json, rotulo).toEqual({ erro: 'busca_indisponivel' });
      expect(await linhaGuarda(`${numero}|2027-03-10`), `${rotulo}: erro não entra na guarda`).toBeUndefined();
      // A próxima busca do mesmo voo vai de novo à API (e, agora com resposta boa, acha o voo).
      casos[numero] = { corpo: EX.UM_TRECHO };
      const deNovo = await buscarNovo(numero, '2027-03-10');
      expect(deNovo.status, `${rotulo} depois: ${deNovo.texto}`).toBe(200);
      expect(falso.de(numero), rotulo).toBe(2);
    }
  });

  it('C13: a API não responde em 5 s (demora 6 s) → 503 busca_indisponivel, sem esperar a resposta', async () => {
    relogio('2027-03-05T12:00:00Z');
    const falso = servidorFalso(() => ({ corpo: EX.UM_TRECHO, demoraMs: 6000 }));
    const ana = await pessoa('Ana');
    const numero = numeroNovo();
    const t0 = performance.now();
    const r = await buscar(ana, numero, '2027-03-10');
    const ms = performance.now() - t0;
    expect(r.status, r.texto).toBe(503);
    expect(r.json).toEqual({ erro: 'busca_indisponivel' });
    expect(ms, 'desiste perto dos 5 s').toBeGreaterThanOrEqual(4500);
    expect(ms, 'não espera os 6 s').toBeLessThan(6000);
    expect(falso.de(numero)).toBe(1);
    expect(await linhaGuarda(`${numero}|2027-03-10`)).toBeUndefined();
  });
});

// =====================================================================================================================
describe('C11: guarda de 7 dias (voo_busca)', () => {
  it('Interface: voo_busca com chave NUMERO|AAAA-MM-DD, resultado JSON só com campos de VooEncontrado e expira_em em ms', async () => {
    const agora = relogio('2027-03-05T12:00:00Z');
    servidorFalso();
    const ana = await pessoa('Ana');
    const numero = numeroNovo();
    expect((await buscar(ana, numero.toLowerCase().replace(/^(..)/, '$1 '), '2027-03-10')).status).toBe(200);
    const linha = await linhaGuarda(`${numero}|2027-03-10`);
    expect(linha, 'linha da guarda com a chave normalizada').toBeDefined();
    expect(linha!.expira_em).toBe(agora + 7 * DIA_MS);
    const resultado = JSON.parse(linha!.resultado) as unknown;
    expect(
      [...chavesDe(resultado)].filter((k) => !CAMPOS_GUARDA.has(k)),
      'campos fora de VooEncontrado',
    ).toEqual([]);
    expect(linha!.resultado).not.toContain('PR-XXX');
    expect(linha!.resultado).not.toContain('SBGR');
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'voo_busca' AND sql LIKE '%expira_em%'",
    ).all();
    expect(results.length, 'índice por expira_em').toBeGreaterThanOrEqual(1);
  });

  it('C11: o mesmo voo duas vezes em 7 dias (mesmo escrito de outro jeito, e por outra pessoa) faz um pedido só', async () => {
    const agora = relogio('2027-03-05T12:00:00Z');
    const falso = servidorFalso();
    const ana = await pessoa('Ana');
    const bia = await pessoa('Bia');
    const numero = numeroNovo();
    const primeira = await buscar(ana, numero, '2027-03-20');
    expect(primeira.status).toBe(200);
    vi.setSystemTime(agora + 7 * DIA_MS - 60_000);
    const segunda = await buscar(bia, `${numero.slice(0, 2)}-${numero.slice(2)}`.toLowerCase(), '2027-03-20');
    expect(segunda.status).toBe(200);
    expect(segunda.json).toEqual(primeira.json);
    expect(falso.de(numero)).toBe(1);
  });

  it('C11: depois de 7 dias (relógio do teste), outro pedido; a guarda renova e a linha vencida de outro voo some', async () => {
    const agora = relogio('2027-03-05T12:00:00Z');
    const falso = servidorFalso();
    const ana = await pessoa('Ana');
    const [a, b] = [numeroNovo(), numeroNovo()];
    expect((await buscar(ana, a, '2027-03-20')).status).toBe(200);
    expect((await buscar(ana, b, '2027-03-20')).status).toBe(200);
    expect(await linhaGuarda(`${b}|2027-03-20`)).toBeDefined();
    vi.setSystemTime(agora + 7 * DIA_MS + 60_000);
    const depois = await buscar(ana, a, '2027-03-20');
    expect(depois.status, depois.texto).toBe(200);
    expect(falso.de(a), 'depois de 7 dias vai de novo à API').toBe(2);
    expect((await linhaGuarda(`${a}|2027-03-20`))!.expira_em).toBe(agora + 14 * DIA_MS + 60_000);
    expect(await linhaGuarda(`${b}|2027-03-20`), 'linha vencida apagada').toBeUndefined();
    expect(
      (await guarda()).filter((l) => l.expira_em <= Date.now()),
      'nenhuma linha vencida',
    ).toEqual([]);
  });
});

// =====================================================================================================================
describe('C12: cota do mês (voo_cota)', () => {
  it('Configuração: VOO_BUSCAS_MES vale 180 na produção (o Worker dos testes)', () => {
    expect(LIMITE_MES).toBe(180);
  });

  it('C12: com usadas = VOO_BUSCAS_MES → 503 busca_indisponivel, sem pedido; a guarda válida ainda responde', async () => {
    relogio('2027-06-15T12:00:00Z');
    const falso = servidorFalso();
    const ana = await pessoa('Ana');
    try {
      const guardado = numeroNovo();
      expect((await buscar(ana, guardado, '2027-06-20')).status).toBe(200);
      await fixarCota('2027-06', LIMITE_MES);
      const r = await buscar(ana, numeroNovo(), '2027-06-20');
      expect(r.status, r.texto).toBe(503);
      expect(r.json).toEqual({ erro: 'busca_indisponivel' });
      expect(falso.pedidos, 'nenhum pedido novo').toHaveLength(1);
      expect(await usadas('2027-06')).toBe(LIMITE_MES);
      const daGuarda = await buscar(ana, guardado, '2027-06-20');
      expect(daGuarda.status, 'guarda responde sem gastar').toBe(200);
      expect(falso.pedidos).toHaveLength(1);
      expect(await usadas('2027-06')).toBe(LIMITE_MES);
    } finally {
      await apagarCota('2027-06');
    }
  });

  it('C12: 2 buscas simultâneas com uma unidade sobrando → só uma chega ao servidor falso; a outra recebe 503', async () => {
    relogio('2027-07-15T12:00:00Z');
    const falso = servidorFalso();
    const [ana, bia] = [await pessoa('Ana'), await pessoa('Bia')];
    try {
      await fixarCota('2027-07', LIMITE_MES - 1);
      const rs = await Promise.all([buscar(ana, numeroNovo(), '2027-07-20'), buscar(bia, numeroNovo(), '2027-07-20')]);
      expect(rs.map((r) => r.status).sort(), rs.map((r) => r.texto).join(' | ')).toEqual([200, 503]);
      expect(rs.find((r) => r.status === 503)!.json).toEqual({ erro: 'busca_indisponivel' });
      expect(falso.pedidos).toHaveLength(1);
      expect(await usadas('2027-07')).toBe(LIMITE_MES);
    } finally {
      await apagarCota('2027-07');
    }
  });

  it('Interface: cada busca que vai à API soma 1 no mês corrente em UTC (AAAA-MM), mesmo sem linha do mês antes; a guarda não soma', async () => {
    // 01/08/2027 01:00 UTC = 31/07 22:00 em São Paulo: o mês é 2027-08.
    relogio('2027-08-01T01:00:00Z');
    servidorFalso();
    const ana = await pessoa('Ana');
    await apagarCota('2027-07');
    await apagarCota('2027-08');
    try {
      const numero = numeroNovo();
      expect((await buscar(ana, numero, '2027-08-05')).status).toBe(200);
      expect(await usadas('2027-08')).toBe(1);
      expect(await usadas('2027-07')).toBeUndefined();
      expect((await buscar(ana, numero, '2027-08-05')).status).toBe(200);
      expect(await usadas('2027-08'), 'a guarda não gasta').toBe(1);
    } finally {
      await apagarCota('2027-08');
    }
  });
});

// =====================================================================================================================
describe('C14: sessão e limite por usuário', () => {
  it('C14: sem sessão → 401, sem pedido à API', async () => {
    relogio('2027-03-05T12:00:00Z');
    const falso = servidorFalso();
    const r = await semSessao().pedir('GET', '/api/voos?numero=AB1234&data=2027-03-10');
    expect(r.status, r.texto).toBe(401);
    expect(falso.pedidos).toHaveLength(0);
  });

  it('C14: 11 buscas em um minuto pela mesma pessoa → a 11.ª recebe 429 muitas_buscas; outra pessoa continua buscando', async () => {
    relogio('2027-03-05T12:00:00Z');
    servidorFalso();
    const ana = await pessoa('Ana');
    const numero = numeroNovo();
    const status: number[] = [];
    let ultima = null as Awaited<ReturnType<typeof buscar>> | null;
    for (let i = 0; i < 11; i++) {
      ultima = await buscar(ana, numero, '2027-03-10');
      status.push(ultima.status);
    }
    expect(status).toEqual([...Array(10).fill(200), 429]);
    expect(ultima!.json).toEqual({ erro: 'muitas_buscas' });
    const bia = await pessoa('Bia');
    expect((await buscar(bia, numero, '2027-03-10')).status, 'o limite é por usuário').toBe(200);
  });
});

// =====================================================================================================================
describe('C16: a chave nunca sai', () => {
  it('C16: a chave não aparece em resposta (corpo e cabeçalhos), erro, log nem na guarda, nem quando a API a devolve no erro', async () => {
    relogio('2027-03-05T12:00:00Z');
    const logs: unknown[][] = [];
    for (const m of ['log', 'error', 'warn', 'info', 'debug'] as const)
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a));
    const casos: Record<string, RespostaFalsa> = {};
    servidorFalso((url) => casos[url.pathname.split('/')[3]!]!);
    const ana = await pessoa('Ana');
    const lista: [string, RespostaFalsa][] = [
      ['200', { corpo: EX.UM_TRECHO }],
      ['404', { corpo: [] }],
      ['401 com a chave no corpo', { status: 401, corpo: { message: `Invalid API key: ${CHAVE}` } }],
      ['500 com a chave no corpo', { status: 500, corpo: { message: `erro interno (X-RapidAPI-Key: ${CHAVE})` } }],
      ['rede com a chave na mensagem', { erro: new Error(`falha de rede, X-RapidAPI-Key=${CHAVE}`) }],
      ['corpo que não é JSON', { status: 200, corpo: undefined }],
    ];
    const respostas: string[] = [];
    for (const [rotulo, resp] of lista) {
      const numero = numeroNovo();
      casos[numero] = resp;
      const r = await buscar(ana, numero, '2027-03-10');
      respostas.push(`${rotulo}: ${r.status} ${r.texto} ${JSON.stringify([...r.cabecalhos])}`);
    }
    // Sem chave no ambiente também não vaza (nem por mensagem de erro).
    const semChave = await pessoa('Bia', envSem('AERODATABOX_KEY'));
    const r = await buscar(semChave, numeroNovo(), '2027-03-10');
    respostas.push(`sem chave: ${r.status} ${r.texto} ${JSON.stringify([...r.cabecalhos])}`);
    for (const t of respostas) expect(t).not.toContain(CHAVE);
    const textoDosLogs = logs
      .flat()
      .map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : typeof x === 'string' ? x : JSON.stringify(x)))
      .join('\n');
    expect(textoDosLogs).not.toContain(CHAVE);
    expect(JSON.stringify(await guarda())).not.toContain(CHAVE);
  });
});
