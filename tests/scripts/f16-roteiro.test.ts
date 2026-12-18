import { describe, expect, it } from 'vitest';

// F16, C1 (função): qual viagem o app abre sozinho. "Em andamento": início ≤ hoje ≤ fim; com mais de uma, a que começou
// por último; empate, o menor id. Sem nenhuma, a próxima (menor início futuro; mesmo empate). Só passadas: nenhuma.

interface Viagem {
  id: string;
  nome: string;
  dataInicio: string;
  dataFim: string;
  papel: 'criador' | 'membro';
  membros: number;
}
// Caminho numa variável: o tsconfig dos testes de scripts não aceita o código da tela, e o TypeScript não o segue assim.
const CAMINHO = new URL('../../src/client/roteiro.ts', import.meta.url).href;
const { viagemParaAbrir } = (await import(CAMINHO)) as {
  viagemParaAbrir(viagens: Viagem[], hoje: string): string | null;
};

const HOJE = '2027-06-15';
const v = (id: string, dataInicio: string, dataFim: string): Viagem => ({
  id,
  nome: `Viagem ${id}`,
  dataInicio,
  dataFim,
  papel: 'membro',
  membros: 1,
});

const PASSADA = v('a-passada', '2027-05-01', '2027-06-14');
const ANDAMENTO = v('m-andamento', '2027-06-10', '2027-06-20');
const PROXIMA = v('p-proxima', '2027-06-16', '2027-06-18');
const DISTANTE = v('b-distante', '2027-09-01', '2027-09-05');

const CASOS: [string, Viagem[], string | null][] = [
  ['nenhuma viagem', [], null],
  ['só passadas', [PASSADA, v('outra', '2026-01-01', '2026-01-02')], null],
  ['em andamento, futura e passada', [DISTANTE, PASSADA, PROXIMA, ANDAMENTO], ANDAMENTO.id],
  ['sem em andamento: a futura que começa antes', [DISTANTE, PASSADA, PROXIMA], PROXIMA.id],
  ['uma só, futura', [DISTANTE], DISTANTE.id],
  ['começa hoje: em andamento', [v('hoje', HOJE, '2027-06-30')], 'hoje'],
  ['termina hoje: em andamento', [PROXIMA, v('hoje', '2027-06-01', HOJE)], 'hoje'],
  ['um dia só, hoje (B1)', [v('hoje', HOJE, HOJE)], 'hoje'],
  ['acabou ontem (B9): não abre', [v('ontem', '2027-06-01', '2027-06-14')], null],
  ['começa amanhã: é a próxima', [DISTANTE, v('amanha', '2027-06-16', '2027-06-16')], 'amanha'],
  [
    'duas em andamento: a que começou por último',
    [v('a-antiga', '2027-06-01', '2027-06-30'), v('z-recente', '2027-06-14', '2027-06-16')],
    'z-recente',
  ],
  [
    'em andamento com o mesmo início: menor id',
    [v('bb', '2027-06-14', '2027-06-16'), v('aa', '2027-06-14', '2027-06-30'), v('cc', '2027-06-14', '2027-06-15')],
    'aa',
  ],
  [
    'próximas com o mesmo início: menor id',
    [v('cc', '2027-07-01', '2027-07-02'), v('bb', '2027-07-01', '2027-07-09'), DISTANTE],
    'bb',
  ],
  ['virada de ano', [v('reveillon', '2026-12-28', '2027-06-15'), v('futura', '2028-01-01', '2028-01-02')], 'reveillon'],
];

describe('C1: viagemParaAbrir', () => {
  for (const [nome, viagens, esperado] of CASOS)
    it(`C1: ${nome} → ${esperado ?? 'nenhuma'}, em qualquer ordem da lista, sem mexer nela`, () => {
      const copia = structuredClone(viagens);
      expect(viagemParaAbrir(viagens, HOJE)).toBe(esperado);
      expect(viagemParaAbrir([...viagens].reverse(), HOJE)).toBe(esperado);
      expect(viagens).toEqual(copia);
    });
});
