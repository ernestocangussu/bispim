import { describe, expect, it } from 'vitest';
import { ACERTOS_POR_VIAGEM_MAX, saldosPorPar } from '../../src/shared/gasto';

// F05, PR 2, `saldosPorPar` com acertos (G17, G18, G20, G21), sem tela nem servidor. API: tests/unit/f05-acertos*.test.ts.

type Gasto = Parameters<typeof saldosPorPar>[1][number];
type Acerto = Parameters<typeof saldosPorPar>[2][number];
const TODOS = ['ana', 'beto', 'caio', 'duda'];

function sorteio(semente: number) {
  let s = semente;
  return (ate: number) => {
    s = (Math.imul(s, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((s / 0x80000000) * ate);
  };
}
const gasto = (pagador: string, partes: Record<string, number>, excluido = false): Gasto => {
  const total = Object.values(partes).reduce((a, b) => a + b, 0);
  return {
    ...{ id: crypto.randomUUID(), criadoPor: pagador, pagador, descricao: 'Exemplo', dia: '2027-06-15' },
    ...{ moeda: 'GBP', valor: total, moedaTotal: 'GBP', total, taxaDia: null, informado: false, rev: 1, criadoEm: 1 },
    partes,
    excluido: excluido ? { por: pagador, em: 2 } : null,
  };
};
const acerto = (de: string, para: string, valor: number, desfeito = false): Acerto => ({
  ...{ id: crypto.randomUUID(), de, para, moeda: 'GBP', valor, dia: '2027-06-15', criadoPor: de, criadoEm: 3 },
  cancelado: desfeito ? { por: para, em: 4 } : null,
});

it('Interface: o limite é de 200 acertos por viagem', () => expect(ACERTOS_POR_VIAGEM_MAX).toBe(200));

describe('saldosPorPar com acertos', () => {
  const jantar = gasto('ana', { ana: 500, beto: 500 });

  it('G17 e G18: a dívida inteira quita; a menor deixa o resto; a maior inverte', () => {
    for (const [valor, ana, beto] of [
      [500, {}, {}],
      [499, { beto: 1 }, { ana: -1 }],
      [501, { beto: -1 }, { ana: 1 }],
      [99_999_999, { beto: 500 - 99_999_999 }, { ana: 99_999_999 - 500 }],
    ] as const) {
      expect(saldosPorPar('ana', [jantar], [acerto('beto', 'ana', valor)]), `${valor}`).toEqual(ana);
      expect(saldosPorPar('beto', [jantar], [acerto('beto', 'ana', valor)]), `${valor}`).toEqual(beto);
    }
  });

  it('G20 e G21: o desfeito não conta; o gasto excluído depois do acerto deixa a dívida ao contrário', () => {
    expect(saldosPorPar('ana', [jantar], [acerto('beto', 'ana', 500, true)])).toEqual({ beto: 500 });
    const excluido = { ...jantar, excluido: { por: 'ana', em: 9 } };
    expect(saldosPorPar('ana', [excluido], [acerto('beto', 'ana', 500)])).toEqual({ beto: -500 });
    expect(saldosPorPar('ana', [], [acerto('ana', 'caio', 70)]), 'acerto sem gasto nenhum').toEqual({ caio: 70 });
  });

  it('G17: em 1000 viagens sorteadas, os dois lados veem o mesmo, e pagar todos os pares zera tudo', () => {
    const n = sorteio(17);
    for (let i = 0; i < 1000; i++) {
      const gastos = Array.from({ length: 1 + n(12) }, () => {
        const quem = TODOS.filter(() => n(2) === 1);
        const dentro = quem.length ? quem : [TODOS[n(4)]!];
        return gasto(TODOS[n(4)]!, Object.fromEntries(dentro.map((p) => [p, n(1000)])), n(5) === 0);
      });
      const acertos = Array.from({ length: n(8) }, () => {
        const de = n(4);
        return acerto(TODOS[de]!, TODOS[(de + 1 + n(3)) % 4]!, 1 + n(900), n(4) === 0);
      });
      // Cada um só com o que o servidor lhe manda.
      const ve = (p: string) =>
        saldosPorPar(
          p,
          gastos.filter((g) => g.pagador === p || p in g.partes),
          acertos.filter((a) => a.de === p || a.para === p),
        );
      const antes = Object.fromEntries(TODOS.map((p) => [p, ve(p)]));
      for (const a of TODOS)
        for (const b of TODOS) {
          if (a === b) continue;
          expect(antes[a]![b] ?? 0, `viagem ${i}, ${a} e ${b}`).toBe(0 - (antes[b]![a] ?? 0));
          if ((antes[a]![b] ?? 0) > 0) acertos.push(acerto(b, a, antes[a]![b]!));
        }
      for (const p of TODOS) expect(ve(p), `viagem ${i}, ${p}, tudo pago`).toEqual({});
    }
  });
});
