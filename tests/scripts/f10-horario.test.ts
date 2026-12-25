import { describe, expect, it } from 'vitest';
import { horarioNoDia } from '../../src/shared/horario';

// F10, PR 4, C54: o leitor do horário de abertura, `horarioNoDia` (função pura da Interface). Busca e gravação:
// tests/unit/f10-horario.test.ts; tela: tests/e2e/f10-horario*.spec.ts. Textos da spec ou inventados no mesmo formato.

type Lido = [number, number][] | null;
const h = (hora: number, min = 0) => hora * 60 + min;
const FECHADO: Lido = [];
const de = (a: number, b: number): Lido => [[a, b]];

const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
/** Cada caso diz o dia da semana da data ("seg 2027-02-01"), e a data é conferida antes de ser usada. */
function noDia(texto: string, quando: string) {
  const [semana, dia] = quando.split(' ') as [string, string];
  const data = new Date(`${dia}T00:00:00Z`);
  if (data.toISOString().slice(0, 10) !== dia || SEMANA[data.getUTCDay()] !== semana)
    throw new Error(`data errada no teste: ${quando}`);
  return horarioNoDia(texto, dia);
}
/** Os sete dias seguidos que começam numa segunda-feira. */
const semanaDe = (segunda: string) =>
  Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${segunda}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return `${SEMANA[d.getUTCDay()]} ${d.toISOString().slice(0, 10)}`;
  });
const [JANEIRO, FEVEREIRO, MARCO, MAIO, JULHO] = [
  semanaDe('2027-01-11'),
  semanaDe('2027-02-01'),
  semanaDe('2027-03-01'),
  semanaDe('2027-05-03'),
  semanaDe('2027-07-05'),
] as [string[], string[], string[], string[], string[]];

type Caso = [texto: string, quando: string, esperado: Lido];
const conferir = (grupo: string, casos: Caso[]) =>
  describe(grupo, () => {
    it.each(casos)('C54: %s, %s', (texto, quando, esperado) => expect(noDia(texto, quando)).toEqual(esperado));
  });

const DUAS: Lido = [
  [h(12), h(15)],
  [h(18), h(22)],
];
const MUSEU = 'We-Mo 09:30-18:30; Dec 25 off; PH off';

conferir('Dias da semana e faixas', [
  ['Tu-Su 10:00-17:00', 'seg 2027-02-08', FECHADO],
  ['Tu-Su 10:00-17:00', 'ter 2027-02-09', de(h(10), h(17))],
  ['Tu-Su 10:00-17:00', 'dom 2027-02-07', de(h(10), h(17))],
  ['Mo-Sa 12:00-15:00,18:00-22:00', 'sáb 2027-02-06', DUAS],
  ['Mo-Sa 12:00-15:00, 18:00-22:00', 'sáb 2027-02-06', DUAS],
  ['Mo-Sa 12:00-15:00,18:00-22:00', 'dom 2027-02-07', FECHADO],
  ['Sa,Su 10:00-14:00', 'dom 2027-02-07', de(h(10), h(14))],
  ['Sa,Su 10:00-14:00', 'sex 2027-03-05', FECHADO],
  // Intervalo que passa do domingo.
  ['Fr-Mo 10:00-14:00', 'dom 2027-02-07', de(h(10), h(14))],
  ['Fr-Mo 10:00-14:00', 'seg 2027-02-08', de(h(10), h(14))],
  ['Fr-Mo 10:00-14:00', 'ter 2027-02-09', FECHADO],
  ['10:00-17:00', 'qua 2027-02-10', de(h(10), h(17))],
]);

conferir('Terça fechada, 25/12 e feriado', [
  [MUSEU, 'ter 2027-06-15', FECHADO],
  [MUSEU, 'qua 2027-06-16', de(h(9, 30), h(18, 30))],
  [MUSEU, 'seg 2027-06-14', de(h(9, 30), h(18, 30))],
  [MUSEU, 'sáb 2027-12-25', FECHADO],
  [MUSEU, 'sex 2027-12-24', de(h(9, 30), h(18, 30))],
  [MUSEU, 'dom 2027-12-26', de(h(9, 30), h(18, 30))],
  ['Mo-Fr 09:00-17:00; PH off', 'qui 2027-02-04', de(h(9), h(17))],
  ['Mo-Fr 09:00-17:00; PH off', 'sáb 2027-02-06', FECHADO],
  ['Mo-Fr 09:00-17:00; PH 10:00-12:00', 'qui 2027-02-04', de(h(9), h(17))],
]);

conferir('Depois de ";" substitui; depois de "," com dia, soma', [
  ['Mo-Fr 09:00-18:00; We off', 'qua 2027-02-03', FECHADO],
  ['Mo-Fr 09:00-18:00; We off', 'qui 2027-02-04', de(h(9), h(18))],
  ['Mo-Su 09:00-18:00; We 10:00-12:00', 'qua 2027-02-03', de(h(10), h(12))],
  [
    'Mo-Fr 08:00-12:00, We 14:00-18:00',
    'qua 2027-02-03',
    [
      [h(8), h(12)],
      [h(14), h(18)],
    ],
  ],
  ['Mo-Fr 08:00-12:00, We 14:00-18:00', 'qui 2027-02-04', de(h(8), h(12))],
  ['Mo-Fr 09:00-18:00, Sa 10:00-13:00', 'sáb 2027-02-06', de(h(10), h(13))],
  ['Mo-Fr 09:00-18:00, Sa 10:00-13:00', 'dom 2027-02-07', FECHADO],
  ['Mo-Su 10:00-17:00; Aug 10:00-20:00', 'dom 2027-08-01', de(h(10), h(20))],
  ['Mo-Su 10:00-17:00; Aug 10:00-20:00', 'sáb 2027-07-31', de(h(10), h(17))],
]);

conferir('Madrugada e 24 horas', [
  ['17:00-02:00', 'sex 2027-03-05', de(h(17), h(26))],
  ['17:00-26:00', 'sex 2027-03-05', de(h(17), h(26))],
  ['Fr,Sa 18:00-02:00', 'sáb 2027-02-06', de(h(18), h(26))],
  ['Tu-Su 18:00-24:00', 'ter 2027-02-09', de(h(18), h(24))],
  ['24/7', 'seg 2027-02-01', de(0, h(24))],
  ['24/7', 'sáb 2027-12-25', de(0, h(24))],
  ['Mo-Fr 00:00-24:00', 'seg 2027-02-01', de(0, h(24))],
]);

conferir('Estação, datas e época sem regra', [
  ['Apr-Oct 09:00-18:00', 'seg 2027-02-01', null],
  ['Apr-Oct 09:00-18:00', 'qua 2027-03-31', null],
  ['Apr-Oct 09:00-18:00', 'qui 2027-04-01', de(h(9), h(18))],
  ['Apr-Oct 09:00-18:00', 'dom 2027-10-31', de(h(9), h(18))],
  ['Apr-Oct 09:00-18:00', 'seg 2027-11-01', null],
  // A estação que vira o ano.
  ['Oct-Mar 10:00-16:00', 'qui 2027-09-30', null],
  ['Oct-Mar 10:00-16:00', 'sex 2027-10-01', de(h(10), h(16))],
  ['Oct-Mar 10:00-16:00', 'sex 2027-12-31', de(h(10), h(16))],
  ['Oct-Mar 10:00-16:00', 'sex 2027-01-01', de(h(10), h(16))],
  ['Oct-Mar 10:00-16:00', 'qua 2027-03-31', de(h(10), h(16))],
  ['Oct-Mar 10:00-16:00', 'qui 2027-04-01', null],
  // O dia da semana que falta numa época com regra é fechado.
  ['Oct-Mar Tu-Su 10:00-16:00', 'seg 2027-01-11', FECHADO],
  ['Oct-Mar Tu-Su 10:00-16:00', 'seg 2027-07-05', null],
  // Datas, também virando o ano.
  ['Oct 25-Feb 28 10:00-16:00', 'dom 2027-10-24', null],
  ['Oct 25-Feb 28 10:00-16:00', 'seg 2027-10-25', de(h(10), h(16))],
  ['Oct 25-Feb 28 10:00-16:00', 'dom 2027-02-28', de(h(10), h(16))],
  ['Oct 25-Feb 28 10:00-16:00', 'seg 2027-03-01', null],
  // 29/02.
  ['Mo-Su 10:00-17:00; Feb 29 off', 'ter 2028-02-29', FECHADO],
  ['Mo-Su 10:00-17:00; Feb 29 off', 'seg 2028-02-28', de(h(10), h(17))],
  ['Mo-Su 10:00-17:00; Feb 29 off', 'seg 2027-03-01', de(h(10), h(17))],
  ['Feb 10:00-16:00', 'ter 2028-02-29', de(h(10), h(16))],
  ['Tu 10:00-16:00', 'ter 2028-02-29', de(h(10), h(16))],
  ['Oct 25-Feb 28 10:00-16:00', 'ter 2028-02-29', null],
]);

describe('Fechado para obra', () => {
  it.each(['off', 'closed', 'Mo-Su off', 'Mo-Su closed'])('C54 (borda): "%s": fechado em todos os dias', (texto) => {
    for (const quando of [...FEVEREIRO, ...JULHO, 'ter 2028-02-29', 'sáb 2027-12-25'])
      expect(noDia(texto, quando), quando).toEqual([]);
  });
});

describe('P422: fechado fora da época', () => {
  it.each(['Apr-Oct 09:00-18:00; Mo off', 'Apr-Oct 09:00-18:00; Mo closed'])(
    'C54 (P422): "%s": fora da época, null nos sete dias; na época, só a segunda fechada',
    (texto) => {
      for (const quando of FEVEREIRO) expect(noDia(texto, quando), quando).toBeNull();
      for (const quando of MAIO)
        expect(noDia(texto, quando), quando).toEqual(quando.startsWith('seg') ? [] : [[h(9), h(18)]]);
    },
  );

  it.each(['Apr-Oct 09:00-18:00; Nov-Mar off', 'Apr-Oct 09:00-18:00; off'])(
    'C54 (P422): "%s": continua fechado em fevereiro, nos sete dias',
    (texto) => {
      for (const quando of FEVEREIRO) expect(noDia(texto, quando), quando).toEqual([]);
    },
  );

  it('C54 (P422): com uma regra de horário que vale o ano todo, ou sem nenhuma data no texto, a folga semanal é "fechado"', () => {
    for (const quando of FEVEREIRO) {
      const folga = quando.startsWith('seg');
      expect(noDia('Mo-Su 09:00-17:00; Jun-Aug 09:00-20:00; Mo off', quando), quando).toEqual(
        folga ? [] : [[h(9), h(17)]],
      );
      expect(noDia('09:00-17:00; Mo off', quando), quando).toEqual(folga ? [] : [[h(9), h(17)]]);
    }
  });
});

describe('P423: época depois da vírgula', () => {
  const LOJA = 'Nov-Feb: Mo-Sa 09:00-18:00, Su 10:30-18:00; Apr-Sep: Mo-Sa 09:00-20:00, Su 10:30-20:00';
  it('C54 (P423): a regra depois da vírgula herda a época da anterior; em março, null nos sete dias', () => {
    for (const [semana, fim] of [
      [JANEIRO, 18],
      [JULHO, 20],
    ] as const)
      for (const quando of semana)
        expect(noDia(LOJA, quando), quando).toEqual([[quando.startsWith('dom') ? h(10, 30) : h(9), h(fim)]]);
    for (const quando of MARCO) expect(noDia(LOJA, quando), quando).toBeNull();
  });

  it('C54 (P423): depois de ";", nada é herdado', () => {
    const texto = 'Nov-Feb: Mo-Sa 09:00-18:00; Su 10:30-18:00';
    for (const quando of ['dom 2027-01-17', 'dom 2027-07-11'])
      expect(noDia(texto, quando), quando).toEqual([[h(10, 30), h(18)]]);
  });

  it('C54 (P423): depois da vírgula, só um dia da semana é aceito: com data própria, null, e nunca a época da anterior', () => {
    const texto = 'Nov-Feb Mo-Sa 09:00-18:00, Jul Su 10:30-18:00';
    for (const quando of [...JANEIRO, ...JULHO]) expect(noDia(texto, quando), quando).toBeNull();
  });
});

describe('P433: data avulsa antes da vírgula', () => {
  const NATAL = semanaDe('2027-12-20');
  it.each([
    'Mo-Sa 09:00-18:00; Dec 25 off, Su 10:00-14:00',
    'Mo-Sa 09:00-18:00; Dec 25 closed, Su 10:00-14:00',
    'Mo-Sa 09:00-18:00; Dec 24-26 off, Su 10:00-14:00',
    'Mo-Sa 09:00-18:00; Dec 24-26 closed, Su 10:00-14:00',
    'Mo-Sa 09:00-18:00; Nov-Mar off, Su 10:00-14:00',
    'Mo-Sa 09:00-18:00; Dec 25 10:00-12:00, Su 10:00-14:00',
    'Dec 25 10:00-12:00, Su 10:00-14:00',
  ])('C54 (P433): "%s": null em todos os dias', (texto) => {
    for (const quando of [...FEVEREIRO, ...JULHO, ...NATAL]) expect(noDia(texto, quando), quando).toBeNull();
  });

  it('C54 (P433): com ";" no lugar da vírgula, o texto continua legível', () => {
    const texto = 'Mo-Sa 09:00-18:00; Dec 25 off; Su 10:00-14:00';
    for (const quando of [...FEVEREIRO, ...NATAL]) {
      const esperado = quando.startsWith('dom') ? [[h(10), h(14)]] : [[h(9), h(18)]];
      expect(noDia(texto, quando), quando).toEqual(quando.endsWith('12-25') ? [] : esperado);
    }
  });
});

describe('Recusas', () => {
  it.each([
    ['ano', '2027 Mo-Su 10:00-17:00'],
    ['ano numa data', 'Mo-Su 10:00-17:00; 2027 Dec 24 off'],
    ['comentário entre aspas', 'Mo-Su 10:00-17:00 "com reserva"'],
    ['só um comentário', '"ligue antes"'],
    ['fim aberto', 'Mo-Su 10:00+'],
    ['semana do mês', 'Mo-Su 10:00-17:00; Mo[1] off'],
    ['Páscoa', 'Mo-Su 10:00-17:00; easter off'],
    ['nascer e pôr do sol', 'sunrise-sunset'],
    ['pôr do sol no fim', 'Mo-Su 10:00-sunset'],
    ['número da semana', 'week 1-53 Mo-Su 10:00-17:00'],
    ['texto livre', 'todos os dias, das 10 às 17'],
    ['hora que não existe', 'Mo-Su 10:75-17:00'],
    ['dia que não existe', 'Mo-Xx 10:00-17:00'],
    ['vazio', ''],
  ])('C54: %s: null em todos os dias, mesmo com outra parte legível', (_, texto) => {
    for (const quando of [...FEVEREIRO, ...JULHO, 'sáb 2027-12-25']) expect(noDia(texto, quando), quando).toBeNull();
  });
});
