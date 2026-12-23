import { describe, expect, it } from 'vitest';
import { fechaAoSoltar, posicaoDaFolha } from '../../src/client/arrasto';

// I08: a regra do gesto da folha, sem tela. Os 8 px do limiar são da tela (i08-folha.passkey.spec.ts): estas funções recebem
// o que o dedo andou, e a Interface não fala em limiar nelas.

describe('posicaoDaFolha', () => {
  it('C1: para baixo, livre: 1:1 com o dedo, sem teto', () => {
    for (const dy of [0, 1, 8, 9, 24, 48, 49, 100, 300, 900]) expect(posicaoDaFolha(dy, false), `${dy}`).toBe(dy);
  });

  for (const travada of [false, true])
    it(`C6: para cima, ${travada ? 'travada' : 'livre'}: sobe com resistência, nunca mais de 16 px`, () => {
      let antes = 0;
      for (const dy of [-1, -8, -16, -17, -50, -200, -800, -5000]) {
        const y = posicaoDaFolha(dy, travada);
        expect(y, `${dy}: sobe`).toBeLessThan(0);
        expect(y, `${dy}: teto`).toBeGreaterThanOrEqual(-16);
        expect(Math.abs(y), `${dy}: não passa do dedo`).toBeLessThanOrEqual(-dy);
        expect(y, `${dy}: não desce de novo`).toBeLessThanOrEqual(antes);
        antes = y;
      }
      expect(Math.abs(posicaoDaFolha(-16, travada)), 'há resistência já em 16 px').toBeLessThan(16);
    });

  it('C7: para baixo, travada: desce com resistência, nunca mais de 48 px', () => {
    let antes = 0;
    for (const dy of [1, 8, 24, 48, 49, 100, 300, 900, 5000]) {
      const y = posicaoDaFolha(dy, true);
      expect(y, `${dy}: desce`).toBeGreaterThan(0);
      expect(y, `${dy}: teto`).toBeLessThanOrEqual(48);
      expect(y, `${dy}: não passa do dedo`).toBeLessThanOrEqual(dy);
      expect(y, `${dy}: não sobe de novo`).toBeGreaterThanOrEqual(antes);
      antes = y;
    }
    expect(posicaoDaFolha(48, true), 'há resistência já em 48 px').toBeLessThan(48);
  });

  for (const travada of [false, true])
    it(`parada em 0, ${travada ? 'travada' : 'livre'}`, () => {
      expect(posicaoDaFolha(0, travada)).toBeCloseTo(0, 10);
    });
});

describe('fechaAoSoltar', () => {
  const solta = (dy: number, velocidade: number, altura = 500, travada = false) =>
    fechaAoSoltar({ dy, velocidade, altura, travada });

  it('C2: parado, só fecha com mais de 40% da altura', () => {
    for (const altura of [200, 500, 800]) {
      expect(solta(altura * 0.4 - 1, 0, altura), `${altura}: antes`).toBe(false);
      expect(solta(altura * 0.4, 0, altura), `${altura}: 40% exatos não são "mais de"`).toBe(false);
      expect(solta(altura * 0.4 + 1, 0, altura), `${altura}: depois`).toBe(true);
    }
  });

  it('C2: deslize rápido: mais de 0,5 px/ms e pelo menos 24 px', () => {
    expect(solta(24, 0.51), '24 px bastam').toBe(true);
    expect(solta(23.9, 0.51), 'menos de 24 px').toBe(false);
    expect(solta(23.9, 5), 'menos de 24 px, por mais rápido que seja').toBe(false);
    expect(solta(24, 0.5), '0,5 exato não é "mais de"').toBe(false);
    expect(solta(100, 0.49), 'devagar').toBe(false);
  });

  it('C3: soltar já movendo para cima não fecha, por mais embaixo que esteja', () => {
    for (const v of [-0.01, -0.3, -3]) for (const dy of [30, 201, 499]) expect(solta(dy, v), `${dy}, ${v}`).toBe(false);
  });

  it('C6: puxada para cima não fecha', () => {
    for (const v of [-1, 0, 1]) expect(solta(-100, v), `${v}`).toBe(false);
  });

  it('C7: travada não fecha nunca', () => {
    for (const [dy, v] of [
      [201, 0],
      [499, 0],
      [100, 2],
      [499, 5],
    ] as const)
      expect(solta(dy, v, 500, true), `${dy}, ${v}`).toBe(false);
  });
});
