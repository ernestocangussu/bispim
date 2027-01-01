import { describe, expect, it } from 'vitest';
import { decidirEnvio } from '../../src/client/conferencia';

// F16, PR 3e, D31, D33 e D34: o que o app diz de um anexo, sem tela. Uma linha por célula da tabela da decisão. "Novo" é o
// anexo de mesmo nome e tamanho que não estava entre os conhecidos quando este envio começou. Tudo inventado.

type Envio = Parameters<typeof decidirEnvio>[0];
type Fim = Parameters<typeof decidirEnvio>[1];
type Lista = Parameters<typeof decidirEnvio>[2];
type Decisao = ReturnType<typeof decidirEnvio>;

const envio = (antes: string[] = [], name = 'um.pdf', size = 10): Envio => ({
  arquivo: { name, size },
  antes: new Set(antes),
});
const anexo = (id: string, nome = 'um.pdf', tamanho = 10) => ({ id, nome, tamanho });
const FINS: Fim[] = ['gravou', 'recusado', 'incompleto', 'incerto', 'de-novo'];

const SITUACOES: [string, Lista, Envio[], Record<Fim, Decisao>][] = [
  [
    'a lista falhou',
    null,
    [],
    {
      gravou: 'anexado',
      recusado: 'nao-salvo',
      incompleto: 'confira',
      incerto: 'confira',
      'de-novo': 'confira',
    },
  ],
  [
    'nenhum novo: só um que já estava e outro de outro nome',
    [anexo('velho'), anexo('x', 'dois.pdf')],
    [],
    {
      gravou: 'anexado',
      recusado: 'nao-salvo',
      incompleto: 'nao-salvo',
      incerto: 'confira',
      'de-novo': 'enviar',
    },
  ],
  [
    'há um novo, e nenhum outro em dúvida',
    [anexo('velho'), anexo('novo')],
    [],
    {
      gravou: 'anexado',
      recusado: 'nao-salvo',
      incompleto: 'anexado',
      incerto: 'anexado',
      'de-novo': 'igual',
    },
  ],
  [
    'há um novo, e um outro em dúvida que o explica',
    [anexo('velho'), anexo('novo')],
    [envio(['velho'])],
    {
      gravou: 'anexado',
      recusado: 'nao-salvo',
      incompleto: 'igual',
      incerto: 'igual',
      'de-novo': 'igual',
    },
  ],
];

describe('D31, D33 e D34: a tabela inteira', () => {
  for (const [situacao, lista, outros, esperado] of SITUACOES)
    for (const fim of FINS)
      it(`${fim}, ${situacao}: ${esperado[fim]}`, () => {
        expect(decidirEnvio(envio(['velho']), fim, lista, outros)).toBe(esperado[fim]);
      });
});

describe('os limites', () => {
  /** O que cada fim sem resposta diz quando não há nenhum novo, e quando há um com certeza. */
  const nenhum = { incompleto: 'nao-salvo', incerto: 'confira', 'de-novo': 'enviar' } as const;
  const certo = { incompleto: 'anexado', incerto: 'anexado', 'de-novo': 'igual' } as const;
  for (const fim of ['incompleto', 'incerto', 'de-novo'] as const) {
    it(`${fim}: lista vazia não tem novo, e não é o mesmo que lista que falhou`, () => {
      expect(decidirEnvio(envio(), fim, [])).toBe(nenhum[fim]);
    });
    it(`${fim}: mesmo nome e outro tamanho, ou mesmo tamanho e outro nome, não é novo`, () => {
      expect(decidirEnvio(envio(), fim, [anexo('a', 'um.pdf', 11)])).toBe(nenhum[fim]);
      expect(decidirEnvio(envio(), fim, [anexo('a', 'Um.pdf', 10)])).toBe(nenhum[fim]);
    });
    it(`${fim}: se "antes" já tem o próprio anexo, ele não conta como novo`, () => {
      expect(decidirEnvio(envio(['a']), fim, [anexo('a')])).toBe(nenhum[fim]);
      expect(decidirEnvio(envio(['a']), fim, [anexo('a'), anexo('b')])).toBe(certo[fim]);
    });
    it(`${fim}: vários novos, sem ou com menos dúvidas do que novos`, () => {
      expect(decidirEnvio(envio(), fim, [anexo('a'), anexo('b')])).toBe(certo[fim]);
      expect(decidirEnvio(envio(), fim, [anexo('a'), anexo('b')], [envio()])).toBe(certo[fim]);
    });
    it(`${fim}: 2 outros em dúvida e 2 novos, ou 2 em dúvida e 1 novo: igual`, () => {
      expect(decidirEnvio(envio(), fim, [anexo('a'), anexo('b')], [envio(), envio()])).toBe('igual');
      expect(decidirEnvio(envio(), fim, [anexo('a')], [envio(), envio()])).toBe('igual');
    });
    it(`${fim}: outro em dúvida que não pode explicar o novo não conta`, () => {
      const naoExplicam = [envio([], 'dois.pdf'), envio([], 'um.pdf', 11), envio(['a'])];
      for (const outro of naoExplicam) expect(decidirEnvio(envio(), fim, [anexo('a')], [outro])).toBe(certo[fim]);
      expect(decidirEnvio(envio(), fim, [anexo('a')], naoExplicam)).toBe(certo[fim]);
    });
    it(`${fim}: outro em dúvida, e nenhum novo`, () => {
      expect(decidirEnvio(envio(), fim, [], [envio()])).toBe(nenhum[fim]);
    });
  }
  it('não muda o que recebe', () => {
    const [e, lista, outros] = [envio(['velho']), [anexo('velho'), anexo('a')], [envio()]];
    const copia = structuredClone([e, lista, outros]);
    for (const fim of FINS) decidirEnvio(e, fim, lista, outros);
    expect([e, lista, outros]).toEqual(copia);
  });
});
