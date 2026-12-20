import { describe, expect, it } from 'vitest';
import { avisoDoAtraso, lerAtraso, prepararAtraso, sortear, sorteadorDoTeste } from '../e2e/i01-atraso.ts';

// I01, C23: a validação e o sorteio do atraso. A configuração real do Playwright com valor inválido:
// i01-playwright.test.ts. A espera nas rotas: tests/e2e/i01-atraso.spec.ts.

const PEDIDOS = ['GET /api/me', 'GET /api/viagens', 'GET /api/viagens/praia', 'GET /api/me', 'POST /api/viagens'];
const atrasos = (semente: string, teste: string, pedidos = PEDIDOS) => {
  const s = sorteadorDoTeste(semente, teste, 80);
  return pedidos.map((p) => [p, s(p)] as const);
};

describe('C23: E2E_ATRASO_MS', () => {
  it('C23: ausente, vazia ou 0 é desligado: sem semente e sem aviso', () => {
    for (const valor of [undefined, '', '0']) {
      expect(lerAtraso(valor)).toBe(0);
      const env: Record<string, string | undefined> = { E2E_ATRASO_MS: valor };
      prepararAtraso(env);
      expect(env.E2E_ATRASO_SEMENTE).toBeUndefined();
      expect(avisoDoAtraso(env)).toBeNull();
    }
  });

  it('C23: aceita inteiros até 1000 e recusa o resto, dizendo o limite', () => {
    for (const valor of ['1', '80', '1000']) expect(lerAtraso(valor)).toBe(Number(valor));
    for (const valor of ['-1', '1001', '99999', '1.5', '1e2', '0x10', '080', '80ms', ' 80', ' ', 'sim', 'NaN'])
      expect(() => lerAtraso(valor), JSON.stringify(valor)).toThrow(/inteiro de 0 a 1000/);
  });
});

describe('C23: E2E_ATRASO_SEMENTE', () => {
  it('C23: ligado sem semente, escolhe uma; com semente, mantém; as duas aparecem no aviso', () => {
    const env: Record<string, string | undefined> = { E2E_ATRASO_MS: '80' };
    prepararAtraso(env);
    expect(env.E2E_ATRASO_SEMENTE).toMatch(/^[0-9a-f]{8}$/);
    expect(avisoDoAtraso(env)).toContain(`E2E_ATRASO_SEMENTE=${env.E2E_ATRASO_SEMENTE}`);
    const dada = { E2E_ATRASO_MS: '80', E2E_ATRASO_SEMENTE: 'abc' };
    prepararAtraso(dada);
    expect(dada.E2E_ATRASO_SEMENTE).toBe('abc');
    expect(avisoDoAtraso(dada)).toContain('E2E_ATRASO_SEMENTE=abc');
  });

  it('C23: a mesma semente e o mesmo teste dão os mesmos atrasos; outra semente ou outro teste, não', () => {
    expect(atrasos('s1', 'teste A')).toEqual(atrasos('s1', 'teste A'));
    expect(atrasos('s2', 'teste A')).not.toEqual(atrasos('s1', 'teste A'));
    expect(atrasos('s1', 'teste B')).not.toEqual(atrasos('s1', 'teste A'));
  });

  it('C23: a ordem entre pedidos diferentes não muda o atraso de cada um; o segundo igual tem o seu', () => {
    const ordem = [...PEDIDOS].reverse();
    const porPedido = (l: ReturnType<typeof atrasos>) => l.map((x) => JSON.stringify(x)).sort();
    expect(porPedido(atrasos('s1', 't', ordem))).toEqual(porPedido(atrasos('s1', 't')));
    const [primeiro, segundo] = atrasos('s1', 't', ['GET /api/me', 'GET /api/me']);
    expect(primeiro![1]).not.toEqual(segundo![1]);
  });

  it('C23: um id sorteado no caminho (UUID) não muda o atraso', () => {
    const um = atrasos('s1', 't', ['GET /api/viagens/10028816-5747-421d-a2ff-4ce96bcac2e0/convites']);
    const outro = atrasos('s1', 't', ['GET /api/viagens/fe0c1a52-9d1f-4a6b-8b1e-2f6f0f6f7a11/convites']);
    expect(um[0]![1]).toEqual(outro[0]![1]);
  });

  it('o sorteio cobre de 0 ao máximo, inclusive, sem sair dele', () => {
    const vistos = new Set(Array.from({ length: 500 }, (_, i) => sortear(5, 's', i)));
    expect([...vistos].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
});
