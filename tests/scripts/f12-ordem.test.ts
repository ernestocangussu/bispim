import { describe, expect, it } from 'vitest';
import { ITENS_POR_DIA_MAX } from '../../src/shared/roteiro';

// F12, PR 1 (funções puras da Interface): a lista gravada vira a ordem do dia (`ordenarDia`), e o movimento de um lugar
// (`moverLugar`). API: tests/unit/f12-ordem.test.ts; tela: tests/e2e/f12-*.spec.ts. Reservas e lugares inventados.

interface Item {
  tipo: 'reserva' | 'lugar';
  reserva?: { id: string };
  lugar?: { id: string };
}
// Caminho numa variável: o tsconfig dos testes de scripts não aceita o código da tela, e o TypeScript não o segue assim.
const CAMINHO = new URL('../../src/client/roteiro.ts', import.meta.url).href;
const { ordenarDia, moverLugar } = (await import(CAMINHO)) as {
  ordenarDia(reservas: { id: string }[], lugares: { id: string }[], ordem: string[] | null): Item[];
  moverLugar(itens: Item[], lugarId: string, para: number): Item[];
};

const DIA = '2027-02-08';
/** Reserva do dia, na hora dada. Os ids em maiúscula são reservas; em minúscula, lugares. */
const reserva = (id: string, hora: string | null = '10:00') => ({
  id,
  tipo: 'outro',
  titulo: id,
  inicio: { local: hora ? `${DIA}T${hora}` : DIA, fuso: 'Europe/London' },
  fim: null,
});
const lugar = (id: string, ...dias: string[]) => ({ id, nome: id, dias: dias.length ? dias : [DIA] });
const R = (ids: string) => [...ids].map((id) => reserva(id));
const L = (ids: string) => [...ids].map((id) => lugar(id));
const idDe = (i: Item) => (i.tipo === 'reserva' ? i.reserva! : i.lugar!).id;
const texto = (itens: Item[]) => itens.map(idDe).join('');
/** "ABab" = reservas A e B, lugares a e b. */
const dia = (reservas: string, lugares: string, ordem: string | null) =>
  texto(ordenarDia(R(reservas), L(lugares), ordem === null ? null : [...ordem]));

function permutacoes(s: string): string[] {
  if (s.length < 2) return [s];
  return [...s].flatMap((c, i) => permutacoes(s.slice(0, i) + s.slice(i + 1)).map((p) => c + p));
}
/** Todas as ordens do dia com as reservas A, B e C por hora e os lugares a, b e c em qualquer posição. */
const TODAS = permutacoes('ABCabc').filter((p) => p.replace(/[a-z]/g, '') === 'ABC');

it('Interface: o limite de itens por dia', () => {
  expect(ITENS_POR_DIA_MAX).toBe(500);
});

describe('ordenarDia', () => {
  it('C1: sem lista gravada, reservas primeiro e depois os lugares, cada grupo na ordem recebida', () => {
    const [reservas, lugares] = [R('AB'), L('zab')];
    expect(ordenarDia(reservas, lugares, null)).toEqual([
      { tipo: 'reserva', reserva: reservas[0] },
      { tipo: 'reserva', reserva: reservas[1] },
      ...lugares.map((l) => ({ tipo: 'lugar', lugar: l })),
    ]);
  });

  it('Bordas: dia vazio, só com reservas, só com lugares, com lista e sem', () => {
    for (const ordem of [null, '', 'xY']) {
      expect(dia('', '', ordem), `vazio, ${ordem}`).toBe('');
      expect(dia('AB', '', ordem), `só reservas, ${ordem}`).toBe('AB');
      expect(dia('', 'ba', ordem), `só lugares, ${ordem}`).toBe('ba');
    }
    expect(dia('', 'abc', 'cab')).toBe('cab');
    expect(dia('AB', '', 'BA')).toBe('AB');
  });

  it('C2: o lugar fica antes, entre ou depois das reservas, como na lista: as 120 ordens possíveis de 3 e 3', () => {
    expect(TODAS).toHaveLength(120);
    expect(TODAS.map((p) => dia('ABC', 'abc', p))).toEqual(TODAS);
    // A ordem em que os lugares chegam da API não importa.
    expect(TODAS.map((p) => dia('ABC', 'cba', p))).toEqual(TODAS);
  });

  it('C3: as reservas ficam na ordem do dia com qualquer das 720 listas, e nenhum item some nem se repete', () => {
    for (const p of permutacoes('ABCabc')) {
      const r = dia('ABC', 'abc', p);
      expect(r.replace(/[a-z]/g, ''), p).toBe('ABC');
      expect([...r].sort().join(''), p).toBe('ABCabc');
    }
  });

  it('C3: dia todo primeiro e depois por hora, mesmo que a lista gravada diga o contrário', () => {
    const doDia = [reserva('T', null), reserva('M', '09:00'), reserva('N', '20:00')];
    expect(texto(ordenarDia(doDia, L('a'), ['N', 'M', 'a', 'T']))).toBe('TMaN');
    expect(texto(ordenarDia(doDia, L('a'), ['a', 'N', 'T', 'M']))).toBe('aTMN');
  });

  it('Borda: duas reservas na mesma hora ficam na ordem da API, diga a lista o que disser', () => {
    const [a, b] = [reserva('A', '10:00'), reserva('B', '10:00')];
    for (const lista of [null, ['B', 'A'], ['A', 'B']]) {
      expect(texto(ordenarDia([a, b], [], lista))).toBe('AB');
      expect(texto(ordenarDia([b, a], [], lista))).toBe('BA');
    }
  });

  it('Regra 2: o lugar segue a reserva logo antes dele na lista; se ela muda de hora, ele vai junto', () => {
    expect(dia('AB', 'ab', 'AaBb')).toBe('AaBb');
    expect(dia('BA', 'ab', 'AaBb')).toBe('BbAa');
    expect(dia('BA', 'abc', 'cAaBb')).toBe('cBbAa');
  });

  it('C4: tirar do dia um item qualquer não muda a ordem dos outros, em todas as ordens; o id que sobra na lista é ignorado', () => {
    for (const p of TODAS)
      for (const fora of 'ABCabc') {
        const [rs, ls] = ['ABC'.replace(fora, ''), 'abc'.replace(fora, '')];
        expect(dia(rs, ls, p), `${p} sem ${fora}`).toBe(p.replace(fora, ''));
      }
    // Todas as reservas saem; todos os lugares saem.
    for (const p of TODAS) {
      expect(dia('', 'abc', p)).toBe(p.replace(/[A-Z]/g, ''));
      expect(dia('ABC', '', p)).toBe('ABC');
    }
  });

  it('C4: lugar novo no dia vai para o fim, na ordem recebida, depois até de uma reserva nova', () => {
    expect(dia('AB', 'nab', 'aAbB')).toBe('aAbBn');
    expect(dia('AB', 'nma', 'aAB')).toBe('aABnm');
    expect(dia('ABC', 'na', 'aAB')).toBe('aABCn');
  });

  it('C4: reserva nova entra na hora dela, sem mudar a ordem dos lugares entre si', () => {
    // X é nova: antes, no meio e depois das que estão na lista.
    for (const p of TODAS)
      for (const rs of ['XABC', 'AXBC', 'ABXC', 'ABCX']) {
        const r = dia(rs, 'abc', p);
        expect(r.replace(/[a-z]/g, ''), p).toBe(rs);
        expect(r.replace('X', ''), `${p} com ${rs}`).toBe(p);
      }
  });

  it('C5: um lugar em dois dias tem posição própria em cada um', () => {
    const l = lugar('a', DIA, '2027-02-09');
    const [um, dois] = [[reserva('A')], [reserva('B')]];
    expect(texto(ordenarDia(um, [l], ['a', 'A']))).toBe('aA');
    expect(texto(ordenarDia(dois, [l], ['B', 'a']))).toBe('Ba');
  });

  it('Interface: não altera o que recebe, nem com tudo congelado', () => {
    const [rs, ls, ordem] = [R('AB'), L('ab'), ['b', 'x', 'B', 'a', 'A']];
    const copia = structuredClone([rs, ls, ordem]);
    for (const x of [rs, ls, ordem]) Object.freeze(x);
    // b no começo; a, depois da B, que vem depois da A.
    expect(texto(ordenarDia(rs, ls, ordem))).toBe('bABa');
    expect([rs, ls, ordem]).toEqual(copia);
  });
});

describe('moverLugar', () => {
  const itens = (ordem: string) =>
    ordenarDia(R(ordem.replace(/[a-z]/g, '')), L(ordem.replace(/[A-Z]/g, '')), [...ordem]);
  const mover = (ordem: string, id: string, para: number) => texto(moverLugar(itens(ordem), id, para));

  it('C2: `para` é a posição final, do primeiro ao último, para cima e para baixo', () => {
    expect([0, 1, 2, 3].map((p) => mover('AaBb', 'a', p))).toEqual(['aABb', 'AaBb', 'ABab', 'ABba']);
    expect([0, 1, 2, 3].map((p) => mover('AaBb', 'b', p))).toEqual(['bAaB', 'AbaB', 'AabB', 'AaBb']);
  });

  it('Interface: fora dos limites, vale o mais perto', () => {
    for (const p of [-1, -100, Number.NEGATIVE_INFINITY]) expect(mover('AaBb', 'b', p), `${p}`).toBe('bAaB');
    for (const p of [4, 100, Number.POSITIVE_INFINITY]) expect(mover('AaBb', 'a', p), `${p}`).toBe('ABba');
    expect([-1, 0, 1].map((p) => mover('a', 'a', p))).toEqual(['a', 'a', 'a']);
  });

  it('Interface: id desconhecido ou de reserva não move nada', () => {
    for (const id of ['x', '', 'A', 'B'])
      for (const p of [0, 1, 3, 9]) expect(mover('AaBb', id, p), `${id} para ${p}`).toBe('AaBb');
    expect(moverLugar([], 'a', 0)).toEqual([]);
  });

  it('C2/C3: em toda ordem, lugar e posição: o lugar para onde se pediu, as reservas por hora, e a lista gravada dá a mesma tela', () => {
    for (const p of TODAS)
      for (const id of 'abc')
        for (let para = 0; para < 6; para++) {
          const r = mover(p, id, para);
          const rotulo = `${p}: ${id} para ${para}`;
          expect(r.indexOf(id), rotulo).toBe(para);
          expect(r.replace(id, ''), rotulo).toBe(p.replace(id, ''));
          expect(dia('ABC', 'abc', r), rotulo).toBe(r);
        }
  });

  it('Interface: devolve outra lista e não altera a recebida', () => {
    const antes = Object.freeze(itens('AaBb')) as Item[];
    const copia = structuredClone(antes);
    const depois = moverLugar(antes, 'a', 3);
    expect(antes).toEqual(copia);
    expect(depois).not.toBe(antes);
    expect([...depois].sort((x, y) => idDe(x).localeCompare(idDe(y)))).toEqual(
      [...antes].sort((x, y) => idDe(x).localeCompare(idDe(y))),
    );
  });
});
