import { describe, expect, it } from 'vitest';
import { TIPOS_RESERVA } from '../../src/shared/reserva';

// F16, C19 (função): os filtros da aba Reservas. Um grupo por tipo, na ordem de TIPOS_RESERVA, só com os tipos do filtro
// e só os que têm reserva; dentro do grupo, a ordem recebida; a lista recebida não muda. Nada no filtro: lista vazia.

type Filtro = 'todas' | 'transporte' | 'hospedagem' | 'passeios';
interface Reserva {
  id: string;
  tipo: string;
}
// Caminho numa variável: o tsconfig dos testes de scripts não aceita o código da tela, e o TypeScript não o segue assim.
const CAMINHO = new URL('../../src/client/filtros.ts', import.meta.url).href;
const { reservasPorTipo } = (await import(CAMINHO)) as {
  reservasPorTipo(reservas: Reserva[], filtro: Filtro): { tipo: string; reservas: Reserva[] }[];
};

// Pela spec (Interface, Reservas), e não pelo código.
const ORDEM = ['voo', 'trem', 'onibus', 'traslado', 'hospedagem', 'evento', 'atracao', 'restaurante', 'outro'];
const DO_FILTRO: Record<Exclude<Filtro, 'todas'>, string[]> = {
  transporte: ['voo', 'trem', 'onibus', 'traslado'],
  hospedagem: ['hospedagem'],
  passeios: ['evento', 'atracao', 'restaurante', 'outro'],
};
const PARCIAIS = Object.keys(DO_FILTRO) as Exclude<Filtro, 'todas'>[];

const r = (id: string, tipo: string): Reserva => ({ id, tipo });
/** Três de cada tipo, com os tipos e os ids fora de ordem. */
const MISTURADAS = [2, 0, 1].flatMap((n) => [...ORDEM].reverse().map((tipo) => r(`${tipo}-${n}`, tipo)));
const resumo = (g: { tipo: string; reservas: Reserva[] }[]) => g.map((x) => [x.tipo, x.reservas.map((y) => y.id)]);

describe('C19: reservasPorTipo', () => {
  it('C19: os tipos da spec são todos os tipos de reserva, na mesma ordem', () => {
    expect([...TIPOS_RESERVA]).toEqual(ORDEM);
  });

  it('C19: "todas": um grupo por tipo, na ordem de TIPOS_RESERVA, com a ordem recebida dentro do grupo', () => {
    expect(resumo(reservasPorTipo(MISTURADAS, 'todas'))).toEqual(ORDEM.map((t) => [t, [`${t}-2`, `${t}-0`, `${t}-1`]]));
  });

  for (const f of PARCIAIS)
    it(`C19: "${f}": só ${DO_FILTRO[f].join(', ')}`, () => {
      expect(resumo(reservasPorTipo(MISTURADAS, f))).toEqual(
        DO_FILTRO[f].map((t) => [t, [`${t}-2`, `${t}-0`, `${t}-1`]]),
      );
    });

  it('C19: somados, os três filtros dão "todas", sem repetir nem perder reserva', () => {
    const somados = PARCIAIS.flatMap((f) => reservasPorTipo(MISTURADAS, f));
    expect(resumo(somados)).toEqual(resumo(reservasPorTipo(MISTURADAS, 'todas')));
    expect(somados.flatMap((g) => g.reservas.map((x) => x.id)).sort()).toEqual(MISTURADAS.map((x) => x.id).sort());
  });

  for (const tipo of ORDEM)
    it(`C19: só com reserva do tipo ${tipo}: aparece em "todas" e em um filtro só; nos outros, lista vazia`, () => {
      const uma = [r('x', tipo)];
      expect(resumo(reservasPorTipo(uma, 'todas'))).toEqual([[tipo, ['x']]]);
      const com = PARCIAIS.filter((f) => reservasPorTipo(uma, f).length > 0);
      expect(com).toEqual(PARCIAIS.filter((f) => DO_FILTRO[f].includes(tipo)));
      expect(com).toHaveLength(1);
      for (const f of PARCIAIS) if (f !== com[0]) expect(reservasPorTipo(uma, f)).toEqual([]);
    });

  it('C19: sem reservas, lista vazia em todos os filtros', () => {
    for (const f of ['todas', ...PARCIAIS] as Filtro[]) expect(reservasPorTipo([], f)).toEqual([]);
  });

  it('C19: não altera a lista recebida nem as reservas', () => {
    const lista = structuredClone(MISTURADAS);
    for (const f of ['todas', ...PARCIAIS] as Filtro[]) reservasPorTipo(lista, f);
    expect(lista).toEqual(MISTURADAS);
    const congelada = Object.freeze(MISTURADAS.map((x) => Object.freeze({ ...x }))) as Reserva[];
    for (const f of ['todas', ...PARCIAIS] as Filtro[]) expect(() => reservasPorTipo(congelada, f)).not.toThrow();
  });
});
