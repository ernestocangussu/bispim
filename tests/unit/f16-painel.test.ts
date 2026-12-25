import { describe, expect, it } from 'vitest';
import { painelAoLado } from '../../src/client/painel';

// F16, PR 3d (D19, D21): quando o painel da reserva cabe ao lado da lista. Limite de 54,5rem (lista de 27, espaço de 1,5 e
// painel de 26). Na tela: f16-painel.spec.ts.

describe('painelAoLado', () => {
  it.each([
    ['letra padrão', 16, 872],
    ['letra a 125%', 20, 1090],
    ['letra a 200%', 32, 1744],
  ])('D19: %s: cabe a partir de 54,5rem exatos, e não um pouco antes', (_, rem, limite) => {
    expect(painelAoLado(limite - 1, rem)).toBe(false);
    expect(painelAoLado(limite - 0.01, rem)).toBe(false);
    expect(painelAoLado(limite, rem)).toBe(true);
    expect(painelAoLado(limite + 1, rem)).toBe(true);
  });

  it('D21: a mesma largura cabe com letra padrão e não cabe a 200%', () => {
    expect(painelAoLado(1000, 16)).toBe(true);
    expect(painelAoLado(1000, 32)).toBe(false);
  });

  it.each([NaN, Infinity, -Infinity, -1, -872])(
    'valor não finito ou negativo (%s), em qualquer um dos dois: falso',
    (x) => {
      expect(painelAoLado(x, 16)).toBe(false);
      expect(painelAoLado(2000, x)).toBe(false);
    },
  );

  it('os dois negativos não viram positivo; área zero não cabe', () => {
    expect(painelAoLado(-872, -16)).toBe(false);
    expect(painelAoLado(0, 16)).toBe(false);
  });
});
