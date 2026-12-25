import { describe, expect, it } from 'vitest';
import { conferirNota, NOTA_LUGAR_MAX, NOTAS_POR_VIAGEM_MAX } from '../../src/shared/lugar';

// F10, PR 6 (função pura da Interface): a limpeza e a contagem da nota do lugar. API: tests/unit/f10-nota.test.ts; tela:
// tests/e2e/f10-nota*.spec.ts. Textos inventados.

/** 11 unidades UTF-16 e 7 pontos de código; a pessoa vê 1. */
const FAMILIA = '👨‍👩‍👧‍👦';
const LONGA = { problema: 'longoDemais' };

it('Interface: limites da nota', () => {
  expect([NOTA_LUGAR_MAX, NOTAS_POR_VIAGEM_MAX]).toEqual([1000, 60_000]);
});

describe('C65: conferirNota', () => {
  it('C65: \\r\\n e \\r viram \\n; as quebras do meio ficam, também as vazias', () => {
    expect(conferirNota('um\r\ndois\rtrês\n\n\nquatro')).toEqual({ nota: 'um\ndois\ntrês\n\n\nquatro' });
  });

  it('C65: tira espaços e linhas vazias das pontas, e só das pontas', () => {
    expect(conferirNota(' \r\n\n\t comprar o  ingresso \n  antes  \n \r\n')).toEqual({
      nota: 'comprar o  ingresso \n  antes',
    });
  });

  it('C65: vazio, só espaços, só quebras ou só caracteres invisíveis: sem nota', () => {
    for (const bruto of ['', '   ', '\n\r\n\t ', '\u00a0\u3000', '\u200b', ' \u200b\u2060\n\ufeff'])
      expect(conferirNota(bruto), JSON.stringify(bruto)).toEqual({ nota: null });
  });

  it('C65: 1.000 caracteres são aceitos e 1.001 não, sem cortar', () => {
    for (const c of ['a', 'ã', '🍷', '🇵🇹']) {
      expect(conferirNota(c.repeat(1000)), c).toEqual({ nota: c.repeat(1000) });
      expect(conferirNota(c.repeat(1001)), c).toEqual(LONGA);
    }
  });

  it('C65: as pontas não contam; as quebras do meio contam 1 cada, também como \\r\\n', () => {
    expect(conferirNota(`  \n${'a'.repeat(1000)}\n  `)).toEqual({ nota: 'a'.repeat(1000) });
    const comQuebra = (n: number) => `${'a'.repeat(n)}\r\n${'b'.repeat(499)}`;
    expect(conferirNota(comQuebra(500))).toEqual({ nota: `${'a'.repeat(500)}\n${'b'.repeat(499)}` });
    expect(conferirNota(comQuebra(501))).toEqual(LONGA);
  });

  it('C65: emoji composto conta 1, mas o texto todo não passa de 5.000 unidades UTF-16', () => {
    expect(FAMILIA).toHaveLength(11);
    const no = (n: number, resto: number) => FAMILIA.repeat(n) + 'a'.repeat(resto);
    // 999 caracteres e 989 de uma letra: contado por unidade, passaria de 1.000.
    expect(conferirNota(no(10, 990))).toEqual({ nota: no(10, 990) });
    expect(conferirNota(no(10, 991))).toEqual(LONGA);
    expect(no(454, 6)).toHaveLength(5000);
    expect(conferirNota(no(454, 6))).toEqual({ nota: no(454, 6) });
    expect(conferirNota(no(454, 7))).toEqual(LONGA);
    expect(conferirNota(FAMILIA.repeat(1000))).toEqual(LONGA);
  });

  it('Interface: o caractere NUL não é aceito, em qualquer posição', () => {
    for (const t of ['\0', 'a\0b', 'a\0', '\0a'])
      expect(conferirNota(t), JSON.stringify(t)).toEqual({ problema: 'naoAceito' });
  });

  it('C69: HTML e link ficam como a pessoa escreveu', () => {
    const t = '<b>oi</b> & <script>x()</script> https://exemplo.test/?a=1&b=2';
    expect(conferirNota(t)).toEqual({ nota: t });
  });
});
