import { describe, expect, it } from 'vitest';
import {
  converter,
  DESCRICAO_MAX,
  GASTOS_POR_VIAGEM_MAX,
  MOEDAS,
  repartir,
  saldosPorPar,
  VALOR_MAX,
} from '../../src/shared/gasto';

// F05, PR 1, funções puras da Interface: conversão (G2, G5), partes (G6), dívida por par e leitura do valor digitado.
// API: tests/unit/f05-*.test.ts; tela: tests/e2e/f05-*.spec.ts. Pessoas e valores inventados.

const TAXAS = { gbpE6: 837_180, brlE6: 6_123_450 };
// O caminho em variável: o tsconfig dos scripts não compila src/client.
const CAMINHO = new URL('../../src/client/gastos.ts', import.meta.url).href;
const { lerValor } = (await import(/* @vite-ignore */ CAMINHO)) as { lerValor(texto: string): number | null };
type Moeda = (typeof MOEDAS)[number];
type Gasto = Parameters<typeof saldosPorPar>[1][number];

/** Sorteio com semente: a mesma sequência em toda rodada. */
function sorteio(semente: number) {
  let s = semente;
  return (ate: number) => {
    s = (Math.imul(s, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((s / 0x80000000) * ate);
  };
}
const soma = (p: Record<string, number>) => Object.values(p).reduce((a, b) => a + b, 0);

it('Interface: moedas e limites', () => {
  expect([...MOEDAS]).toEqual(['GBP', 'EUR', 'BRL']);
  expect([GASTOS_POR_VIAGEM_MAX, VALOR_MAX, DESCRICAO_MAX]).toEqual([300, 99_999_999, 80]);
});

describe('converter', () => {
  it('G2: €50,00 a 0,83718 dá £41,86, sem taxa nenhuma', () => {
    expect(converter(5000, 'EUR', 'GBP', TAXAS)).toBe(4186);
  });

  it('G2: a mesma moeda devolve o próprio valor, até o máximo', () => {
    for (const m of MOEDAS) for (const v of [1, 1234, VALOR_MAX]) expect(converter(v, m, m, TAXAS)).toBe(v);
  });

  it('Interface: a metade arredonda para cima, e só uma vez', () => {
    const t = { gbpE6: 500_000, brlE6: 6_000_000 };
    expect([1, 2, 3, 5].map((v) => converter(v, 'EUR', 'GBP', t))).toEqual([1, 1, 2, 3]);
    // Passando pelo euro com arredondamento no meio, 7 daria 1 euro e 1 centavo de libra; direto, 0,583 dá 1.
    expect([5, 6, 7, 17, 18].map((v) => converter(v, 'BRL', 'GBP', t))).toEqual([0, 1, 1, 1, 2]);
  });

  it('G5: a conversão pode dar zero', () => {
    expect(converter(1, 'BRL', 'GBP', TAXAS)).toBe(0);
  });

  it('Interface: exata em 5 mil casos sorteados, com valores e taxas grandes', () => {
    const n = sorteio(5);
    for (let i = 0; i < 5000; i++) {
      const t = { gbpE6: 1 + n(3_000_000), brlE6: 1 + n(20_000_000) };
      const e6: Record<Moeda, number> = { EUR: 1_000_000, GBP: t.gbpE6, BRL: t.brlE6 };
      const [de, para] = [MOEDAS[n(3)]!, MOEDAS[n(3)]!];
      const v = i % 5 === 0 ? VALOR_MAX - n(100) : 1 + n(VALOR_MAX);
      const [p, q] = [BigInt(v) * BigInt(e6[para]), BigInt(e6[de])];
      const certo = de === para ? BigInt(v) : (2n * p + q) / (2n * q);
      expect(BigInt(converter(v, de, para, t)), `${v} ${de}>${para} ${JSON.stringify(t)}`).toBe(certo);
    }
  });
});

describe('repartir', () => {
  const iguais = (total: number, pessoas: string[], id: string) =>
    repartir(
      total,
      pessoas,
      pessoas.map(() => 1),
      id,
    );

  it('G6: £100,00 para 3 dá 33,33, 33,33 e 33,34; £0,01 para 4 dá 1 centavo a uma pessoa', () => {
    expect(Object.values(iguais(10_000, ['ana', 'beto', 'caio'], 'g1')).sort()).toEqual([3333, 3333, 3334]);
    const um = iguais(1, ['ana', 'beto', 'caio', 'duda'], 'g1');
    expect(Object.keys(um).sort()).toEqual(['ana', 'beto', 'caio', 'duda']);
    expect(Object.values(um).sort()).toEqual([0, 0, 0, 1]);
  });

  it('G6: a soma é sempre o total, ninguém paga mais de 1 centavo a mais e a ordem das pessoas não muda nada', () => {
    const n = sorteio(6);
    for (let i = 0; i < 5000; i++) {
      const pessoas = Array.from({ length: 1 + n(20) }, (_, k) => `p${k}`);
      const total = i % 7 === 0 ? VALOR_MAX - n(50) : 1 + n(i % 2 ? 40 : 1_000_000);
      const partes = iguais(total, pessoas, `gasto-${i}`);
      const v = Object.values(partes);
      expect(soma(partes)).toBe(total);
      expect(Math.max(...v) - Math.min(...v)).toBeLessThanOrEqual(1);
      const giro = n(pessoas.length);
      const outra = [...pessoas.slice(giro), ...pessoas.slice(0, giro)].reverse();
      expect(iguais(total, outra, `gasto-${i}`)).toEqual(partes);
    }
  });

  it('Interface: o centavo que sobra não cai sempre na mesma pessoa', () => {
    const vezes: Record<string, number> = { ana: 0, beto: 0, caio: 0, duda: 0 };
    for (let i = 0; i < 400; i++) {
      const partes = iguais(1, Object.keys(vezes), crypto.randomUUID());
      vezes[Object.keys(partes).find((p) => partes[p] === 1)!]!++;
    }
    for (const [p, v] of Object.entries(vezes)) expect(v, `${p}: ${JSON.stringify(vezes)}`).toBeGreaterThan(40);
  });

  it('Interface: com pesos, os centavos vão aos maiores restos', () => {
    expect(repartir(100, ['ana', 'beto'], [1, 2], 'g')).toEqual({ ana: 33, beto: 67 });
    expect(repartir(200, ['ana', 'beto'], [1, 2], 'g')).toEqual({ ana: 67, beto: 133 });
    const n = sorteio(7);
    for (let i = 0; i < 2000; i++) {
      const pesos = Array.from({ length: 2 + n(6) }, () => 1 + n(VALOR_MAX));
      const total = 1 + n(VALOR_MAX);
      expect(
        soma(
          repartir(
            total,
            pesos.map((_, k) => `p${k}`),
            pesos,
            `g${i}`,
          ),
        ),
      ).toBe(total);
    }
  });
});

describe('saldosPorPar', () => {
  const gasto = (pagador: string, partes: Record<string, number>, excluido = false): Gasto => ({
    id: crypto.randomUUID(),
    criadoPor: pagador,
    pagador,
    descricao: 'Exemplo',
    dia: '2027-06-15',
    moeda: 'GBP',
    valor: soma(partes),
    moedaTotal: 'GBP',
    total: soma(partes),
    taxaDia: null,
    informado: false,
    rev: 1,
    criadoEm: 1,
    partes,
    excluido: excluido ? { por: pagador, em: 2 } : null,
  });

  it('Desenho 2: por par, o que um consumiu do que o outro pagou, menos o contrário; positivo é "me deve"', () => {
    const gastos = [
      gasto('ana', { ana: 500, beto: 500, caio: 500 }),
      gasto('beto', { ana: 200, beto: 200 }),
      // Pagador fora da divisão (G7).
      gasto('ana', { caio: 90 }),
    ];
    expect(saldosPorPar('ana', gastos, [])).toEqual({ beto: 300, caio: 590 });
    expect(saldosPorPar('beto', gastos, [])).toEqual({ ana: -300 });
  });

  it('G8b, Interface: gasto só meu, gasto excluído e quem está quite não aparecem', () => {
    const gastos = [
      gasto('ana', { ana: 900 }),
      gasto('ana', { ana: 100, beto: 100 }, true),
      gasto('ana', { ana: 70, caio: 70 }),
      gasto('caio', { ana: 70, caio: 70 }),
    ];
    expect(saldosPorPar('ana', gastos, [])).toEqual({});
    expect(saldosPorPar('ana', [], [])).toEqual({});
  });

  it('Interface: os dois lados do par veem o mesmo valor, cada um com só os gastos em que está', () => {
    const n = sorteio(8);
    const todos = ['ana', 'beto', 'caio', 'duda'];
    for (let i = 0; i < 500; i++) {
      const gastos = Array.from({ length: 1 + n(12) }, () => {
        const quem = todos.filter(() => n(2) === 1);
        const dentro = quem.length ? quem : [todos[n(4)]!];
        return gasto(todos[n(4)]!, Object.fromEntries(dentro.map((p) => [p, n(1000)])), n(5) === 0);
      });
      const ve = (p: string) => gastos.filter((g) => g.pagador === p || p in g.partes);
      const saldos = Object.fromEntries(todos.map((p) => [p, saldosPorPar(p, ve(p), [])]));
      for (const a of todos)
        for (const b of todos) if (a !== b) expect(saldos[a]![b] ?? 0).toBe(0 - (saldos[b]![a] ?? 0));
    }
  });
});

describe('lerValor', () => {
  it.each([
    ['12,5', 1250],
    ['12.50', 1250],
    ['12', 1200],
    ['0,01', 1],
    ['1.234', 123_400],
    ['1,234', 123_400],
    ['1.234,56', 123_456],
    ['1,234.56', 123_456],
    ['1.234.567', null],
    ['999999,99', VALOR_MAX],
    ['1000000', null],
    ['', null],
    ['   ', null],
    ['0', null],
    ['0,00', null],
    ['-5', null],
    ['-0,01', null],
    ['abc', null],
    ['12a', null],
  ])('Interface e B6: "%s" → %s', (texto, valor) => {
    expect(lerValor(texto)).toBe(valor);
  });
});
