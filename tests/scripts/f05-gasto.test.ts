import { describe, expect, it } from 'vitest';
import {
  converter,
  DESCRICAO_MAX,
  ehPorIgual,
  GASTOS_POR_VIAGEM_MAX,
  MOEDAS,
  repartir,
  saldosPorPar,
  VALOR_MAX,
} from '../../src/shared/gasto';

// F05, PR 1, funções puras da Interface: conversão (G2, G5), partes (G6), dívida por par e leitura do valor digitado.
// PR 4c: quem saiu da viagem com a folha aberta (G44, G28) e a edição sem mudança (G42, P515).
// PR 5: dividir por valores (G48 a G52): a leitura de "por igual", o que falta, passa ou sobra, e a proporção.
// API: tests/unit/f05-*.test.ts; tela: tests/e2e/f05-*.spec.ts. Pessoas e valores inventados.

const TAXAS = { gbpE6: 837_180, brlE6: 6_123_450 };
// O caminho em variável: o tsconfig dos scripts não compila src/client.
const CAMINHO = new URL('../../src/client/gastos.ts', import.meta.url).href;
type Pessoas = { id: string; nome: string; ativo: boolean }[];
type NoGasto = { pagador: string; partes: Record<string, number> };
type Partes = Record<string, number>;
type Divisao =
  | { partes: Partes; resto: string[] }
  | { falta: number }
  | { passa: number }
  | { problema: 'todos_em_branco' | 'sem_resto' };
/** O corpo do `POST`, sem o `id`. */
type Pedido = {
  descricao: string;
  dia: string;
  moeda: Moeda;
  valor: number;
  pagador: string;
  pessoas: string[];
  moedaGrupo: Moeda;
  total: number;
  informado: boolean;
  partes?: Partes | null;
};
const { lerValor, editouSemMudar, mesmoGasto, quemSaiu, pessoasDoGasto, dividirPorValores, completarNaProporcao } =
  (await import(/* @vite-ignore */ CAMINHO)) as {
    lerValor(texto: string): number | null;
    editouSemMudar(v: object): boolean;
    mesmoGasto(g: Gasto, novo: Pedido): boolean;
    quemSaiu(
      pessoas: Pessoas,
      escolha: { pagador: string; pessoas: string[] },
      base: NoGasto | null,
    ): { pagador: string | null; divisao: string[] };
    pessoasDoGasto(pessoas: Pessoas, base: NoGasto | null): Pessoas;
    dividirPorValores(valor: number, total: number, digitados: Record<string, number | null>, id: string): Divisao;
    completarNaProporcao(valor: number, digitados: Partes, id: string): Partes;
  };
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

// PR 5: `repartir` fica congelada. Se um destes números mudar, gastos por igual já gravados passam a parecer "por valores":
// não acerte o teste, desfaça a mudança. São os da versão publicada antes do PR 5.
describe('repartir congelada', () => {
  const N = ['1', '2', '3', '4'].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
  it.each([
    [N[0]!, [3333, 3333, 3334], [0, 1, 0, 0], [2, 3, 3, 2]],
    [N[1]!, [3334, 3333, 3333], [0, 0, 1, 0], [2, 2, 3, 3]],
    [N[2]!, [3333, 3334, 3333], [0, 0, 0, 1], [3, 2, 2, 3]],
    [N[3]!, [3333, 3333, 3334], [1, 0, 0, 0], [3, 3, 2, 2]],
    ['7d9f0a52-3c1e-4b7a-9f42-1b6c5e8d2a90', [3334, 3333, 3333], [0, 1, 0, 0], [2, 3, 3, 2]],
  ])('PR 5, Interface: %s: £100,00 para 3, £0,01 e £0,10 para 4', (id, cem, um, dez) => {
    const quem = ['ana', 'beto', 'caio', 'duda'];
    for (const [total, certo] of [
      [10_000, cem],
      [1, um],
      [10, dez],
    ] as const) {
      const p = quem.slice(0, certo.length);
      const partes = repartir(
        total,
        p,
        p.map(() => 1),
        id,
      );
      expect(partes, `${total}`).toEqual(Object.fromEntries(p.map((x, i) => [x, certo[i]])));
      expect(ehPorIgual(total, partes, id), `${total}: lido como por igual`).toBe(true);
    }
  });

  it('PR 5, G48 e G51: com os valores como pesos: 12,50 e 17,50 em £25,12 e em £33,75, com qualquer id', () => {
    for (const id of N) {
      expect(repartir(2512, ['ana', 'beto'], [1250, 1750], id)).toEqual({ ana: 1047, beto: 1465 });
      expect(repartir(3375, ['ana', 'beto'], [1250, 1750], id)).toEqual({ ana: 1406, beto: 1969 });
      // G52: €30,00 em outro dia, a 0,9 (£27,00), pelas partes gravadas: 1125,36 e 1574,64.
      expect(repartir(2700, ['ana', 'beto'], [1047, 1465], id)).toEqual({ ana: 1125, beto: 1575 });
    }
  });
});

describe('ehPorIgual', () => {
  const ID = '00000000-0000-4000-8000-000000000001';
  it('PR 5: por igual em qualquer ordem das pessoas; por valores, com 1 centavo de diferença ou no lugar errado', () => {
    // Neste id, o centavo que sobra de £10,00 para 3 é do Caio.
    expect(ehPorIgual(1000, { ana: 333, beto: 333, caio: 334 }, ID)).toBe(true);
    expect(ehPorIgual(1000, { caio: 334, beto: 333, ana: 333 }, ID)).toBe(true);
    expect(ehPorIgual(1000, { ana: 334, beto: 333, caio: 333 }, ID)).toBe(false);
    expect(ehPorIgual(1000, { ana: 500, beto: 500 }, ID)).toBe(true);
    expect(ehPorIgual(1000, { ana: 501, beto: 499 }, ID)).toBe(false);
    expect(ehPorIgual(1000, { ana: 1000, beto: 0 }, ID)).toBe(false);
    expect(ehPorIgual(1000, { ana: 1000 }, ID)).toBe(true);
  });

  it('PR 5: 5 mil gastos por igual sorteados, com as pessoas em outra ordem: nenhum é lido como por valores', () => {
    const n = sorteio(51);
    for (let i = 0; i < 5000; i++) {
      const p = Array.from({ length: 1 + n(20) }, (_, k) => `p${k}`);
      const total = i % 7 === 0 ? VALOR_MAX - n(50) : 1 + n(i % 2 ? 40 : 1_000_000);
      const partes = repartir(
        total,
        p,
        p.map(() => 1),
        `g${i}`,
      );
      expect(ehPorIgual(total, Object.fromEntries(Object.entries(partes).reverse()), `g${i}`), `${total}`).toBe(true);
    }
  });
});

describe('dividirPorValores', () => {
  const ID = '00000000-0000-4000-8000-000000000001';
  const dividir = (valor: number, total: number, digitados: Record<string, number | null>, id = ID) => {
    const r = dividirPorValores(valor, total, digitados, id);
    return 'resto' in r ? { ...r, resto: [...r.resto].sort() } : r;
  };

  it('G48: sem conversão, a parte é o digitado; €30,00 com 12,50 e 17,50 vira £10,47 e £14,65', () => {
    expect(dividir(3000, 3000, { ana: 1250, beto: 1750 })).toEqual({ partes: { ana: 1250, beto: 1750 }, resto: [] });
    expect(dividir(3000, 2512, { ana: 1250, beto: 1750 })).toEqual({ partes: { ana: 1047, beto: 1465 }, resto: [] });
  });

  it('G49: £100,00, Ana 10 e três em branco: £30,00 cada um; convertido, o resto também se divide por igual', () => {
    expect(dividir(10_000, 10_000, { ana: 1000, beto: null, caio: null, duda: null })).toEqual({
      partes: { ana: 1000, beto: 3000, caio: 3000, duda: 3000 },
      resto: ['beto', 'caio', 'duda'],
    });
    // €40,00 a 0,83718: £33,49. A Ana fica com um quarto (8,3725) e os outros com três oitavos (12,55875).
    expect(dividir(4000, 3349, { ana: 1000, beto: null, caio: null })).toEqual({
      partes: { ana: 837, beto: 1256, caio: 1256 },
      resto: ['beto', 'caio'],
    });
  });

  it('G50: falta e passa, na moeda paga; todos em branco; não sobra 1 centavo para cada um em branco', () => {
    expect(dividir(3375, 3375, { ana: 1250, beto: 1750 })).toEqual({ falta: 375 });
    expect(dividir(3375, 2825, { ana: 1250, beto: 1750 }), 'convertido').toEqual({ falta: 375 });
    expect(dividir(2900, 2900, { ana: 1250, beto: 1750 })).toEqual({ passa: 100 });
    expect(dividir(2900, 2428, { ana: 1250, beto: 1750 }), 'convertido').toEqual({ passa: 100 });
    expect(dividir(1000, 1000, { ana: null, beto: null })).toEqual({ problema: 'todos_em_branco' });
    expect(dividir(1000, 1000, { ana: 1000, beto: null })).toEqual({ problema: 'sem_resto' });
    expect(dividir(1000, 1000, { ana: 999, beto: null, caio: null })).toEqual({ problema: 'sem_resto' });
    expect(dividir(1000, 1000, { ana: 999, beto: null })).toEqual({ partes: { ana: 999, beto: 1 }, resto: ['beto'] });
    expect(dividir(1000, 1000, { ana: 1100, beto: null }), 'passou, com alguém em branco').toEqual({ passa: 100 });
  });

  it('G50: a parte que a conversão leva a zero é aceita', () => {
    expect(dividir(10_000, 100, { ana: 1, beto: 9999 })).toEqual({ partes: { ana: 0, beto: 100 }, resto: [] });
  });

  it('G48 e G49: em 5 mil contas sorteadas: a soma, o digitado ao centavo, a proporção e o resto por igual', () => {
    const n = sorteio(52);
    for (let i = 0; i < 5000; i++) {
      const quem = Array.from({ length: 2 + n(i % 10 ? 4 : 19) }, (_, k) => `p${k}`);
      const brancos = quem.filter((_, k) => k > 0 && n(3) === 0);
      const teto = i % 11 === 0 ? 4_000_000 : i % 3 === 0 ? 20 : 20_000;
      const digitados: Record<string, number | null> = {};
      for (const p of quem) digitados[p] = brancos.includes(p) ? null : 1 + n(teto);
      const digitado = Object.values(digitados).reduce<number>((a, b) => a + (b ?? 0), 0);
      const resto = brancos.length ? brancos.length + n(teto) : 0;
      const valor = digitado + resto;
      const total = i % 2 ? valor : 1 + n(2 * valor);
      const onde = JSON.stringify({ i, valor, total, digitados });
      const r = dividir(valor, total, digitados, `g${i}`);
      if (!('partes' in r)) throw new Error(`${onde}: ${JSON.stringify(r)}`);
      expect(Object.keys(r.partes).sort(), onde).toEqual([...quem].sort());
      expect(r.resto, onde).toEqual([...brancos].sort());
      expect(soma(r.partes), onde).toBe(total);
      const doResto = brancos.map((p) => r.partes[p]!);
      if (brancos.length) expect(Math.max(...doResto) - Math.min(...doResto), onde).toBeLessThanOrEqual(1);
      for (const p of quem) {
        const exato = ((digitados[p] ?? resto / brancos.length) * total) / valor;
        expect(Math.abs(r.partes[p]! - exato), `${p} ${onde}`).toBeLessThan(1.0001);
        if (valor === total && digitados[p] !== null) expect(r.partes[p], `${p} ${onde}`).toBe(digitados[p]);
      }
      const outra = Object.fromEntries(Object.entries(digitados).reverse());
      expect(dividir(valor, total, outra, `g${i}`), `outra ordem ${onde}`).toEqual(r);
    }
  });
});

describe('completarNaProporcao', () => {
  it('G51: 12,50 e 17,50 numa conta de £33,75 viram 14,06 e 19,69', () => {
    expect(completarNaProporcao(3375, { ana: 1250, beto: 1750 }, 'g')).toEqual({ ana: 1406, beto: 1969 });
  });

  it('G51: em 2 mil contas sorteadas: a soma é o valor, na proporção, e ninguém fica com menos do que digitou', () => {
    const n = sorteio(53);
    for (let i = 0; i < 2000; i++) {
      const digitados = Object.fromEntries(Array.from({ length: 2 + n(19) }, (_, k) => [`p${k}`, 1 + n(5000)]));
      const s = soma(digitados);
      const valor = s + 1 + n(s);
      const r = completarNaProporcao(valor, digitados, `g${i}`);
      expect(soma(r), `${i}`).toBe(valor);
      for (const [p, d] of Object.entries(digitados)) {
        expect(r[p], `${i} ${p}`).toBeGreaterThanOrEqual(d);
        expect(Math.abs(r[p]! - (d * valor) / s), `${i} ${p}`).toBeLessThan(1.0001);
      }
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

describe('editouSemMudar', () => {
  const dados = {
    ...{ pagador: 'ana', descricao: 'Jantar inventado', dia: '2027-06-15', moeda: 'EUR', valor: 5000 },
    ...{ moedaTotal: 'GBP', total: 4186, taxaDia: '2027-06-14', informado: false, partes: { ana: 2093, bia: 2093 } },
  };
  const versao = (o: object) => ({ rev: 1, acao: 'editou', por: 'bia', em: 1, antes: dados, depois: dados, ...o });

  it('G42, P515: edição com antes e depois iguais, mesmo com as partes em outra ordem', () => {
    expect(editouSemMudar(versao({}))).toBe(true);
    expect(editouSemMudar(versao({ depois: structuredClone(dados) }))).toBe(true);
    expect(editouSemMudar(versao({ depois: { ...dados, partes: { bia: 2093, ana: 2093 } } }))).toBe(true);
  });

  it.each([
    ['pagador', 'bia'],
    ['descricao', 'Jantar Inventado'],
    ['dia', '2027-06-14'],
    ['moeda', 'BRL'],
    ['valor', 5001],
    ['moedaTotal', 'EUR'],
    ['total', 4187],
    ['taxaDia', null],
    ['informado', true],
    ['partes', { ana: 2092, bia: 2094 }],
    ['partes', { ana: 2093, caio: 2093 }],
    ['partes', { ana: 2093, bia: 2093, caio: 0 }],
  ])('G42, P515: só %s mudou, para %j: não é "sem mudança"', (campo, valor) => {
    expect(editouSemMudar(versao({ depois: { ...dados, [campo]: valor } }))).toBe(false);
    expect(editouSemMudar(versao({ antes: { ...dados, [campo]: valor } }))).toBe(false);
  });

  it('G42, P515: excluir e restaurar, com os dados iguais, e incluir e tirar continuam como estavam', () => {
    for (const acao of ['excluiu', 'restaurou']) expect(editouSemMudar(versao({ acao })), acao).toBe(false);
    expect(editouSemMudar(versao({ antes: null })), 'incluiu').toBe(false);
    expect(editouSemMudar(versao({ depois: null })), 'tirou').toBe(false);
  });
});

// PR 5, P537: a resposta se perdeu, e o aparelho compara o gasto relido com o que pediu.
// Três ids seguidos: o centavo que sobra de £10,00 cai em cada um dos três, e um id trocado não coincide sempre com o certo.
describe.each([
  { fim: 1, IGUAL: { ana: 333, beto: 333, caio: 334 } },
  { fim: 2, IGUAL: { ana: 334, beto: 333, caio: 333 } },
  { fim: 3, IGUAL: { ana: 333, beto: 334, caio: 333 } },
])('mesmoGasto, id de final $fim', ({ fim, IGUAL }) => {
  const PEDIDO: Pedido = {
    ...{ descricao: 'Jantar inventado', dia: '2027-06-15', moeda: 'GBP', valor: 1000, pagador: 'ana' },
    ...{ pessoas: ['ana', 'beto', 'caio'], moedaGrupo: 'GBP', total: 1000, informado: false },
  };
  /** O gasto gravado por esse pedido, com estas partes. */
  const gravado = (partes: Partes): Gasto => ({
    ...{
      id: `00000000-0000-4000-8000-00000000000${fim}`,
      criadoPor: 'ana',
      pagador: 'ana',
      descricao: PEDIDO.descricao,
    },
    ...{ dia: PEDIDO.dia, moeda: 'GBP', valor: 1000, moedaTotal: 'GBP', total: 1000, taxaDia: null, informado: false },
    ...{ rev: 1, criadoEm: 1, partes, excluido: null },
  });
  /** As mesmas partes, com o centavo em cada uma das outras duas pessoas. */
  const TROCADAS = [
    { ana: 334, beto: 333, caio: 333 },
    { ana: 333, beto: 334, caio: 333 },
    { ana: 333, beto: 333, caio: 334 },
  ].filter((p) => JSON.stringify(p) !== JSON.stringify(IGUAL));
  const VALORES = { ana: 100, beto: 200, caio: 700 };

  it('G53: por valores: as mesmas partes, em qualquer ordem; 1 centavo trocado é outro gasto', () => {
    const g = gravado(VALORES);
    expect(mesmoGasto(g, { ...PEDIDO, partes: { ...VALORES } })).toBe(true);
    const outraOrdem = { ...PEDIDO, pessoas: ['caio', 'beto', 'ana'], partes: { caio: 700, beto: 200, ana: 100 } };
    expect(mesmoGasto(g, outraOrdem), 'outra ordem').toBe(true);
    expect(mesmoGasto(g, { ...PEDIDO, partes: { ana: 101, beto: 199, caio: 700 } }), '1 centavo').toBe(false);
  });

  it.each([
    ['ausente', {}],
    ['nulo', { partes: null }],
  ])('G53: `partes` %s é por igual: o mesmo que o gravado por igual, e outro que o gravado por valores', (_, extra) => {
    const novo = { ...PEDIDO, ...extra };
    expect(mesmoGasto(gravado(IGUAL), novo)).toBe(true);
    const outraOrdem = { ...novo, pessoas: ['caio', 'ana', 'beto'] };
    expect(mesmoGasto(gravado(Object.fromEntries(Object.entries(IGUAL).reverse())), outraOrdem), 'outra ordem').toBe(
      true,
    );
    expect(mesmoGasto(gravado(VALORES), novo), 'gravado por valores').toBe(false);
    expect(TROCADAS).toHaveLength(2);
    for (const t of TROCADAS)
      expect(mesmoGasto(gravado(t), novo), `centavo em outra pessoa: ${JSON.stringify(t)}`).toBe(false);
  });

  it('G53: gravado por igual, e pedido por valores: é outro gasto', () => {
    expect(mesmoGasto(gravado(IGUAL), { ...PEDIDO, partes: VALORES })).toBe(false);
    expect(TROCADAS).toHaveLength(2);
    for (const t of TROCADAS)
      expect(mesmoGasto(gravado(IGUAL), { ...PEDIDO, partes: t }), `1 centavo: ${JSON.stringify(t)}`).toBe(false);
  });

  it('G53: `partes` idênticas às de por igual: é o mesmo gasto', () => {
    expect(mesmoGasto(gravado(IGUAL), { ...PEDIDO, partes: IGUAL })).toBe(true);
  });
});

describe('quemSaiu e pessoasDoGasto', () => {
  const nomes = { ana: 'Ana', bia: 'Bia', caio: 'Caio', duda: 'Duda' };
  type Id = keyof typeof nomes;
  /** Todos na viagem, menos `fora`: com `ativo: false`, ou fora da lista. */
  const grupo = (fora: Id[], como: 'inativo' | 'ausente'): Pessoas =>
    (Object.keys(nomes) as Id[])
      .filter((id) => como === 'inativo' || !fora.includes(id))
      .map((id) => ({ id, nome: nomes[id], ativo: !fora.includes(id) }));
  const NINGUEM = { pagador: null, divisao: [] };
  /** Gasto corrigido: o Caio pagou; a Ana e a Duda dividem. */
  const BASE: NoGasto = { pagador: 'caio', partes: { ana: 500, duda: 500 } };

  for (const como of ['inativo', 'ausente'] as const) {
    const saiu = (fora: Id[], pagador: Id, pessoas: Id[], base: NoGasto | null = null) => {
      const r = quemSaiu(grupo(fora, como), { pagador, pessoas }, base);
      return { ...r, divisao: [...r.divisao].sort() };
    };

    it(`G44: gasto novo, quem saiu ${como}: pagador, divisão, os dois papéis, duas pessoas`, () => {
      expect(saiu(['caio'], 'caio', ['ana', 'bia'])).toEqual({ pagador: 'caio', divisao: [] });
      expect(saiu(['caio'], 'ana', ['ana', 'caio'])).toEqual({ pagador: null, divisao: ['caio'] });
      expect(saiu(['caio'], 'caio', ['ana', 'caio'])).toEqual({ pagador: 'caio', divisao: ['caio'] });
      expect(saiu(['bia', 'caio'], 'caio', ['ana', 'bia'])).toEqual({ pagador: 'caio', divisao: ['bia'] });
      expect(saiu(['bia', 'caio'], 'ana', ['ana', 'bia', 'caio'])).toEqual({ pagador: null, divisao: ['bia', 'caio'] });
    });

    it(`G44: ninguém saiu, ou quem saiu (${como}) não está na escolha: sem pendência`, () => {
      expect(saiu([], 'caio', ['ana', 'bia', 'caio'])).toEqual(NINGUEM);
      expect(saiu(['duda'], 'caio', ['ana', 'bia', 'caio'])).toEqual(NINGUEM);
      expect(saiu([], 'ana', ['ana', 'bia'], BASE)).toEqual(NINGUEM);
    });

    it(`G44 e G28: correção, ex-membro (${como}) que já estava no gasto vale em qualquer papel`, () => {
      expect(saiu(['caio', 'duda'], 'caio', ['ana', 'duda'], BASE)).toEqual(NINGUEM);
      expect(saiu(['caio', 'duda'], 'duda', ['ana', 'caio'], BASE), 'papéis trocados').toEqual(NINGUEM);
    });

    it(`G44 e G28: correção, quem saiu (${como}) e não estava no gasto trava, ao lado do ex-membro que estava`, () => {
      expect(saiu(['bia', 'caio'], 'bia', ['ana', 'caio'], BASE)).toEqual({ pagador: 'bia', divisao: [] });
      expect(saiu(['bia', 'caio'], 'caio', ['ana', 'bia'], BASE)).toEqual({ pagador: null, divisao: ['bia'] });
      expect(saiu(['bia', 'duda'], 'bia', ['ana', 'bia', 'duda'], BASE)).toEqual({ pagador: 'bia', divisao: ['bia'] });
    });

    it(`G26: o gasto de agora não tem mais o ex-membro (${como}) da escolha: trava`, () => {
      const deAgora = { pagador: 'bia', partes: { ana: 500, bia: 500 } };
      expect(saiu(['caio'], 'caio', ['ana', 'caio'], deAgora)).toEqual({ pagador: 'caio', divisao: ['caio'] });
    });
  }

  const ids = (p: Pessoas) => p.map((x) => x.id).sort();
  it('G28: na folha entram os ativos e só os ex-membros que já estavam no gasto, em qualquer papel', () => {
    const p = grupo(['bia', 'caio', 'duda'], 'inativo');
    expect(ids(pessoasDoGasto(p, null)), 'gasto novo').toEqual(['ana']);
    expect(ids(pessoasDoGasto(p, BASE)), 'quem pagou e quem dividia').toEqual(['ana', 'caio', 'duda']);
    expect(ids(pessoasDoGasto(grupo([], 'inativo'), BASE)), 'ninguém saiu').toEqual(['ana', 'bia', 'caio', 'duda']);
  });
});
