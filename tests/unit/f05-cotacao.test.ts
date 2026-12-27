import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exigir, pessoa } from './f03-apoio';
import type { Pessoa } from './f14-apoio';
import {
  cambio,
  comEnv,
  comNoMeio,
  corpo,
  cotacoes,
  dia,
  emCadaPonto,
  FRANKFURTER,
  gravarCotacao,
  postar,
} from './f05-apoio';

// F05, PR 1, pela API: GET /api/viagens/:id/cotacao (G2, G5, B1, B2 e a trava dos 15%, P459). O servidor de câmbio é
// falso. Quem não é membro: f05-gastos.test.ts (G10). Taxas inventadas, menos a do exemplo da spec.

vi.setConfig({ testTimeout: 60_000 });

let ana: Pessoa;
let viagem: string;
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
  ana = await pessoa('Ana');
  viagem = await ana.criarViagem();
});
afterEach(() => void vi.restoreAllMocks());

const pedir = (d: string) => ana.pedir('GET', `/api/viagens/${viagem}/cotacao?dia=${encodeURIComponent(d)}`);
const E6 = { gbpE6: 837_180, brlE6: 6_123_450 };

describe('Leitura', () => {
  it('Interface: pede uma vez a GET /v1/{dia}, base euro, responde as taxas em milionésimos e grava', async () => {
    const pedidos = cambio();
    const d = dia(-3);
    const r = await pedir(d);
    exigir(r, 200);
    expect(r.json).toEqual({ ...E6, taxaDia: d });
    expect(pedidos.map((u) => u.origin + u.pathname)).toEqual([`${FRANKFURTER}/v1/${d}`]);
    expect(pedidos[0]!.searchParams.get('base')).toBe('EUR');
    expect(pedidos[0]!.searchParams.get('symbols')!.split(',').sort()).toEqual(['BRL', 'GBP']);
    expect(await cotacoes()).toEqual([
      { dia: d, gbp_e6: 837_180, brl_e6: 6_123_450, taxa_dia: d, lida_em: expect.any(Number) as number },
    ]);
  });

  it('B1: sábado, domingo ou feriado: vale o último dia útil, e a resposta diz qual', async () => {
    cambio(() => ({ date: dia(-6), GBP: 0.83718, BRL: 6.12345 }));
    for (const n of [-5, -4]) {
      const r = await pedir(dia(n));
      exigir(r, 200);
      expect(r.json).toEqual({ ...E6, taxaDia: dia(-6) });
    }
  });

  it('B2: a primeira leitura de hoje vale para o dia todo, mesmo depois de o BCE publicar outra', async () => {
    let r = { date: dia(-1), GBP: 0.83718, BRL: 6.12345 };
    const pedidos = cambio(() => r);
    exigir(await pedir(dia()), 200);
    r = { date: dia(), GBP: 0.85, BRL: 6.2 };
    const depois = await pedir(dia());
    expect(depois.json).toEqual({ ...E6, taxaDia: dia(-1) });
    expect(pedidos).toHaveLength(1);
  });

  it('B2: duas primeiras leituras ao mesmo tempo, com taxas diferentes: as duas respondem a que ficou gravada', async () => {
    const respostas = [
      { date: dia(-1), GBP: 0.83718, BRL: 6.12345 },
      { date: dia(), GBP: 0.85, BRL: 6.2 },
    ];
    for (let i = 0; i < 8; i++) {
      const d = dia(-20 * i);
      let vez = 0;
      cambio(async () => {
        const minha = respostas[(vez++ + i) % 2]!;
        await new Promise((ok) => setTimeout(ok, vez * 5));
        return { ...minha, date: d };
      });
      const rs = await Promise.all([pedir(d), pedir(d)]);
      const gravada = (await cotacoes()).find((c) => c.dia === d)!;
      for (const r of rs)
        expect(r.json, `rodada ${i}`).toEqual({ gbpE6: gravada.gbp_e6, brlE6: gravada.brl_e6, taxaDia: d });
      vi.restoreAllMocks();
    }
  });

  it('B2: outra leitura entrando em cada ponto do meio: as duas respondem a gravada', async () => {
    await emCadaPonto(async (n) => {
      await env.DB.prepare('DELETE FROM cotacao').run();
      let gbp = 0.83;
      cambio(() => ({ date: dia(), GBP: (gbp += 0.01), BRL: 6.1 }));
      let meio: unknown;
      const { e, idas } = comNoMeio(n, async () => void (meio = (await normal(() => pedir(dia()))).json));
      const antes = ana.enviar;
      const normal = async <T>(fn: () => Promise<T>) => {
        const agora = ana.enviar;
        ana.enviar = antes;
        try {
          return await fn();
        } finally {
          ana.enviar = agora;
        }
      };
      const r = await comEnv(ana, e, () => pedir(dia()));
      exigir(r, 200);
      const [g] = await cotacoes();
      expect(r.json, `ponto ${n}`).toEqual({ gbpE6: g!.gbp_e6, brlE6: g!.brl_e6, taxaDia: dia() });
      if (meio) expect(meio, `ponto ${n}`).toEqual(r.json);
      vi.restoreAllMocks();
      return idas();
    });
  });

  it('B3 e B4: de dois anos atrás até amanhã em UTC; fora disso ou malformado, 400 dia_invalido, sem pedir nada', async () => {
    const pedidos = cambio((d) => ({ date: d > dia() ? dia() : d, GBP: 0.83718, BRL: 6.12345 }));
    for (const n of [-729, 0, 1]) exigir(await pedir(dia(n)), 200, undefined, dia(n));
    const antes = pedidos.length;
    for (const d of [dia(2), dia(-2 * 366 - 2), '', 'ontem', '2027-02-31', '01/02/2027', '../latest', `${dia()}T10:00`])
      exigir(await pedir(d), 400, 'dia_invalido', d);
    exigir(await ana.pedir('GET', `/api/viagens/${viagem}/cotacao`), 400, 'dia_invalido');
    expect(pedidos).toHaveLength(antes);
  });
});

describe('G5: sem cotação', () => {
  const ok = { date: '', GBP: 0.83718, BRL: 6.12345 };
  const json = (corpo: unknown) => Response.json(corpo);
  it.each<[string, () => unknown]>([
    [
      'a rede cai',
      () => {
        throw new TypeError('sem rede');
      },
    ],
    ['500', () => new Response('erro', { status: 500 })],
    ['429', () => new Response('{}', { status: 429 })],
    ['404', () => new Response('{}', { status: 404 })],
    ['não é JSON', () => new Response('<html>')],
    ['corpo vazio', () => json({})],
    ['sem taxas', () => json({ base: 'EUR', date: dia(-1) })],
    ['sem o real', () => json({ base: 'EUR', date: dia(-1), rates: { GBP: 0.83718 } })],
    ['taxa zero', () => ({ ...ok, date: dia(-1), GBP: 0 })],
    ['taxa negativa', () => ({ ...ok, date: dia(-1), BRL: -6 })],
    ['taxa em texto', () => json({ base: 'EUR', date: dia(-1), rates: { GBP: '0.8', BRL: '6' } })],
    ['sem o dia da taxa', () => json({ base: 'EUR', rates: { GBP: 0.83718, BRL: 6.12345 } })],
    ['mais de 10 dias antes do pedido', () => ({ ...ok, date: dia(-12) })],
  ])('G5: %s: 503 sem_cotacao, nada gravado; quando volta, funciona', async (_, resposta) => {
    cambio(resposta);
    exigir(await pedir(dia(-1)), 503, 'sem_cotacao');
    expect(await cotacoes()).toEqual([]);
    vi.restoreAllMocks();
    cambio();
    exigir(await pedir(dia(-1)), 200);
  });

  it('Interface: taxa de exatamente 10 dias antes ainda vale', async () => {
    cambio(() => ({ ...ok, date: dia(-11) }));
    const r = await pedir(dia(-1));
    exigir(r, 200);
    expect(r.json!.taxaDia).toBe(dia(-11));
  });

  it('Interface: serviço que não responde: 503 em uns 3 s', async () => {
    cambio(
      (_, sinal) =>
        new Promise((_ok, falha) => sinal?.addEventListener('abort', () => falha(new DOMException('', 'AbortError')))),
    );
    const inicio = Date.now();
    exigir(await pedir(dia()), 503, 'sem_cotacao');
    const ms = Date.now() - inicio;
    expect(ms).toBeGreaterThan(2000);
    expect(ms).toBeLessThan(4500);
    expect(await cotacoes()).toEqual([]);
  });

  it('Interface: o corpo que nunca termina também conta nos 3 s', async () => {
    cambio(
      (_, sinal) =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode('{"base":'));
              sinal?.addEventListener('abort', () => c.error(new DOMException('', 'AbortError')));
            },
          }),
        ),
    );
    const inicio = Date.now();
    exigir(await pedir(dia()), 503, 'sem_cotacao');
    expect(Date.now() - inicio).toBeLessThan(4500);
  });
});

describe('P459: a trava dos 15%', () => {
  const D = -60;
  /** Lê a taxa de `dia(D)`, 1 libra e 6 reais por euro, mudadas por `gbp` e `brl`. */
  const lerCom = (gbp: number, brl = 6) => {
    cambio((d) => ({ date: d, GBP: gbp, BRL: brl }));
    return pedir(dia(D));
  };
  const base = (n: number, gbpE6 = 1_000_000, brlE6 = 6_000_000) => gravarCotacao(dia(D + n), gbpE6, brlE6);
  const recusa = async (r: Awaited<ReturnType<typeof pedir>>, rotulo = '') => {
    exigir(r, 503, 'sem_cotacao', rotulo);
    expect((await cotacoes()).map((c) => c.dia)).not.toContain(dia(D));
  };

  it.each([-10, -1, 1, 10])(
    'P459: com uma gravada a %d dias: até 15 por cento passa; mais que isso recusa, para cima ou para baixo, em libra ou em real',
    async (n) => {
      for (const [gbp, brl] of [
        [1.16, 6],
        [0.84, 6],
        [1, 6.97],
        [1, 5.04],
        [100, 600],
      ] as const) {
        await env.DB.prepare('DELETE FROM cotacao').run();
        await base(n);
        await recusa(await lerCom(gbp, brl), `${gbp} ${brl}`);
      }
      for (const [gbp, brl] of [
        [1.15, 6],
        [0.85, 6],
        [1.106, 6.63],
      ] as const) {
        await env.DB.prepare('DELETE FROM cotacao').run();
        await base(n);
        exigir(await lerCom(gbp, brl), 200, undefined, `${gbp} ${brl}`);
      }
    },
  );

  it.each([-400, -30, -11, 11, 30])('P459: uma gravada a %d dias, muito diferente, não recusa a nova', async (n) => {
    await base(n, 2_000_000, 1_000_000);
    exigir(await lerCom(1), 200);
  });

  it('P459: passagem comprada há um ano, cotação de hoje: entra, e as de amanhã em diante também', async () => {
    await gravarCotacao(dia(-365), 600_000, 3_000_000);
    cambio((d) => ({ date: d > dia() ? dia() : d, GBP: 0.83718, BRL: 6.12345 }));
    for (const n of [0, 1, -1]) exigir(await pedir(dia(n)), 200);
  });

  it('P459: vale a gravada mais próxima, e não a última nem a mais antiga', async () => {
    await base(-8, 2_000_000);
    await base(-2);
    await base(9, 2_000_000);
    exigir(await lerCom(1.05), 200);
    await env.DB.prepare('DELETE FROM cotacao').run();
    await base(-8);
    await base(2, 2_000_000);
    await base(9);
    await recusa(await lerCom(1.05));
  });

  // O dia do pedido, o `taxaDia` da resposta nova (3 dias antes dele) e o dia em que a gravada foi pedida são todos
  // diferentes: só a conta do dia pedido até o `taxaDia` da gravada dá estes resultados.
  it.each([
    { taxaDia: 10, pedidaEm: 12, doNovo: 13, vale: false },
    { taxaDia: -10, pedidaEm: -8, doNovo: 7, vale: false },
    { taxaDia: -11, pedidaEm: -9, doNovo: 8, vale: true },
    { taxaDia: 11, pedidaEm: 13, doNovo: 14, vale: true },
  ])(
    'P468: gravada com taxaDia a $taxaDia dias do pedido e a $doNovo do taxaDia novo, 50 por cento diferente: aceita = $vale',
    async ({ taxaDia, pedidaEm, vale }) => {
      await gravarCotacao(dia(D + pedidaEm), 1_000_000, 6_000_000, dia(D + taxaDia));
      cambio(() => ({ date: dia(D - 3), GBP: 1.5, BRL: 6 }));
      const r = await pedir(dia(D));
      if (!vale) return recusa(r);
      exigir(r, 200);
      expect(r.json).toEqual({ gbpE6: 1_500_000, brlE6: 6_000_000, taxaDia: dia(D - 3) });
    },
  );

  it('P472 e P468: a trava olha a gravada cujo taxaDia está a até 10 dias do pedido, com o dia dela onde estiver', async () => {
    // [taxaDia, dia] da gravada, em dias contados do pedido; a taxa nova é 30% maior: só passa sem gravada por perto.
    for (const [taxa, gravada, recusa] of [
      [-10, -10, true],
      [-10, -1, true],
      [10, 10, true],
      [10, 20, true],
      [-11, -11, false],
      [-11, -1, false],
      [11, 11, false],
      [11, 21, false],
    ] as const) {
      await env.DB.prepare('DELETE FROM cotacao').run();
      await gravarCotacao(dia(-100 + gravada), 837_180, 6_123_450, dia(-100 + taxa));
      cambio((d) => ({ date: d, GBP: 0.83718 * 1.3, BRL: 6.12345 * 1.3 }));
      const r = await pedir(dia(-100));
      const rotulo = `taxaDia a ${taxa}, dia a ${gravada}`;
      if (recusa) exigir(r, 503, 'sem_cotacao', rotulo);
      else exigir(r, 200, undefined, rotulo);
      vi.restoreAllMocks();
    }
  });

  it('P459: a recusa vale como sem_cotacao também no lançamento, e o valor informado entra', async () => {
    await base(-1);
    await recusa(await lerCom(1.5));
    const beto = await pessoa('Beto');
    exigir(await beto.aceitar((await ana.convidar(viagem)).token), 200);
    const c = corpo(ana, [ana, beto], { moeda: 'EUR', total: 1500, dia: dia(D) });
    exigir(await postar(ana, viagem, c), 409, 'sem_cotacao');
    exigir(await postar(ana, viagem, { ...c, informado: true }), 201);
  });
});
