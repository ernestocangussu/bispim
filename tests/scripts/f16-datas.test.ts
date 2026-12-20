import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// F16, aparência do 2a (funções de src/client/datas.ts): dia curto, período por extenso e duração; e, do 2c, quanto falta
// (C18). O resultado não pode depender do fuso do aparelho: tudo roda em sete fusos. O Node relê process.env.TZ a cada troca.

interface Ponta {
  local: string;
  fuso: string;
  utc: number;
}
interface Reserva {
  tipo: string;
  inicio: Ponta;
  fim: Ponta | null;
}
// Caminho numa variável: o tsconfig dos testes de scripts não aceita o código da tela, e o TypeScript não o segue assim.
const CAMINHO = new URL('../../src/client/datas.ts', import.meta.url).href;
const { diaCurto, periodoPorExtenso, duracaoDaReserva, tempoAte } = (await import(CAMINHO)) as {
  diaCurto(dia: string): string;
  periodoPorExtenso(inicio: string, fim: string): string;
  duracaoDaReserva(r: Reserva): string | null;
  tempoAte(ms: number): string;
};

const original = process.env.TZ;
afterAll(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const DIAS: [string, string][] = [
  ['2027-05-06', 'qui, 6 de mai'], // o exemplo da spec
  ['2027-03-06', 'sáb, 6 de mar'],
  ['2028-02-29', 'ter, 29 de fev'], // bissexto
  ['2028-03-01', 'qua, 1 de mar'],
  ['2027-03-01', 'seg, 1 de mar'],
  ['2026-12-31', 'qui, 31 de dez'],
  ['2027-01-01', 'sex, 1 de jan'],
];
const PERIODOS: [string, string, string, string][] = [
  ['mesmo mês', '2027-05-06', '2027-05-15', '6 a 15 de maio de 2027'],
  ['o mês inteiro', '2027-03-01', '2027-03-31', '1 a 31 de março de 2027'],
  ['meses diferentes', '2027-04-28', '2027-05-03', '28 de abril a 3 de maio de 2027'],
  ['bissexto, dentro do mês', '2028-02-27', '2028-02-29', '27 a 29 de fevereiro de 2028'],
  ['bissexto, entre meses', '2028-02-29', '2028-03-01', '29 de fevereiro a 1 de março de 2028'],
  ['anos diferentes', '2026-12-30', '2027-01-04', '30 de dezembro de 2026 a 4 de janeiro de 2027'],
  ['o mesmo mês em anos diferentes', '2026-05-06', '2027-05-15', '6 de maio de 2026 a 15 de maio de 2027'],
  ['o ano inteiro', '2027-01-01', '2027-12-31', '1 de janeiro a 31 de dezembro de 2027'],
  ['um dia só', '2027-05-06', '2027-05-06', '6 de maio de 2027'],
  ['um dia só, 29 de fevereiro', '2028-02-29', '2028-02-29', '29 de fevereiro de 2028'],
];

/** Ponta com o instante escrito à mão (em UTC), para a conversão de fuso não vir do código testado. */
const p = (local: string, fuso: string, instante: string): Ponta => ({ local, fuso, utc: Date.parse(instante) });
const LIS = 'Europe/Lisbon';
const r = (inicio: Ponta, fim: Ponta | null, tipo = 'voo'): Reserva => ({ tipo, inicio, fim });
/** Começa às 10:00 de Lisboa (inverno) e termina `min` minutos depois. */
const depois = (min: number, tipo = 'voo') => {
  const fim = new Date(Date.UTC(2027, 0, 14, 10, min)).toISOString();
  return r(p('2027-01-14T10:00', LIS, '2027-01-14T10:00Z'), p(fim.slice(0, 16), LIS, fim), tipo);
};
const DURACOES: [string, Reserva, string | null][] = [
  ['45 min', depois(45), '45 min'],
  ['1 min', depois(1), '1 min'],
  ['59 min', depois(59), '59 min'],
  ['uma hora certa', depois(60), '1 h'],
  ['2 h', depois(120), '2 h'],
  ['11 h 15 min', depois(675), '11 h 15 min'],
  ['1 h 1 min', depois(61), '1 h 1 min'],
  ['24 h certas', depois(24 * 60), '24 h'],
  ['acima de 24 h continua em horas', depois(26 * 60 + 30), '26 h 30 min'],
  ['vários dias', depois(10 * 24 * 60), '240 h'],
  [
    'entre fusos: 13 h no relógio, 10 h de verdade',
    r(p('2027-01-14T22:00', 'America/Sao_Paulo', '2027-01-15T01:00Z'), p('2027-01-15T11:00', LIS, '2027-01-15T11:00Z')),
    '10 h',
  ],
  [
    'chega, no relógio local, antes de sair (cruza a linha da data)',
    r(
      p('2027-01-14T10:00', 'Pacific/Auckland', '2027-01-13T21:00Z'),
      p('2027-01-13T19:30', 'Pacific/Honolulu', '2027-01-14T05:30Z'),
    ),
    '8 h 30 min',
  ],
  [
    'fuso de meia hora',
    r(
      p('2027-01-14T10:00', 'Asia/Kolkata', '2027-01-14T04:30Z'),
      p('2027-01-14T12:00', 'Europe/London', '2027-01-14T12:00Z'),
    ),
    '7 h 30 min',
  ],
  [
    'começa o horário de verão: 3 h no relógio, 2 h de verdade',
    r(p('2027-03-28T00:30', LIS, '2027-03-28T00:30Z'), p('2027-03-28T03:30', LIS, '2027-03-28T02:30Z')),
    '2 h',
  ],
  [
    'termina o horário de verão: 3 h no relógio, 4 h de verdade',
    r(p('2027-10-31T00:30', LIS, '2027-10-30T23:30Z'), p('2027-10-31T03:30', LIS, '2027-10-31T03:30Z')),
    '4 h',
  ],
  [
    'vira o ano',
    r(p('2026-12-31T23:30', LIS, '2026-12-31T23:30Z'), p('2027-01-01T00:15', LIS, '2027-01-01T00:15Z')),
    '45 min',
  ],
  [
    'passa por 29 de fevereiro',
    r(p('2028-02-28T12:00', LIS, '2028-02-28T12:00Z'), p('2028-03-01T12:00', LIS, '2028-03-01T12:00Z')),
    '48 h',
  ],
  ['sem fim', r(p('2027-01-14T10:00', LIS, '2027-01-14T10:00Z'), null), null],
  ['fim igual ao início', depois(0), null],
  ['fim antes do início', depois(-30), null],
  ['hospedagem', depois(4 * 24 * 60, 'hospedagem'), null],
  [
    'dia todo só no início',
    r(p('2027-01-14', LIS, '2027-01-14T00:00Z'), p('2027-01-14T10:00', LIS, '2027-01-14T10:00Z'), 'evento'),
    null,
  ],
  [
    'dia todo só no fim',
    r(p('2027-01-14T10:00', LIS, '2027-01-14T10:00Z'), p('2027-01-15', LIS, '2027-01-15T00:00Z'), 'evento'),
    null,
  ],
  [
    'dia todo nas duas pontas',
    r(p('2027-01-14', LIS, '2027-01-14T00:00Z'), p('2027-01-16', LIS, '2027-01-16T00:00Z'), 'evento'),
    null,
  ],
];

const [MIN, HORA, DIA] = [6e4, 36e5, 864e5];
const FALTA: [string, number, string][] = [
  ['nada', 0, '1 min'],
  ['já passou', -5 * MIN, '1 min'],
  ['1 ms', 1, '1 min'],
  ['1 min certo', MIN, '1 min'],
  ['1 min e 1 ms: arredonda para cima', MIN + 1, '2 min'],
  ['45 min', 45 * MIN, '45 min'],
  ['59 min', 59 * MIN, '59 min'],
  ['59 min e 1 s vira hora', 59 * MIN + 1000, '1 h'],
  ['1 h certa', HORA, '1 h'],
  ['1 h e 1 ms', HORA + 1, '1 h 1 min'],
  ['2 h 15 min', 2 * HORA + 15 * MIN, '2 h 15 min'],
  ['2 h 14 min e 30 s', 2 * HORA + 14.5 * MIN, '2 h 15 min'],
  ['23 h 59 min', DIA - MIN, '23 h 59 min'],
  ['23 h 59 min e 1 ms: vira dia', DIA - MIN + 1, '1 dia'],
  ['24 h certas', DIA, '1 dia'],
  ['24 h 59 min: horas para baixo, sem a parte zero', DIA + 59 * MIN, '1 dia'],
  ['25 h', DIA + HORA, '1 dia e 1 h'],
  ['47 h', 47 * HORA, '1 dia e 23 h'],
  ['47 h 59 min', 48 * HORA - MIN, '1 dia e 23 h'],
  ['47 h 59 min e 1 s: vira 2 dias', 48 * HORA - MIN + 1000, '2 dias'],
  ['48 h', 2 * DIA, '2 dias'],
  ['2 dias e 5 h 30 min', 2 * DIA + 5.5 * HORA, '2 dias e 5 h'],
  ['40 dias', 40 * DIA, '40 dias'],
];

for (const [tz, deslocamento] of [
  ['America/Sao_Paulo', 180],
  ['Europe/London', 0],
  ['Pacific/Auckland', -780],
  ['Europe/Lisbon', 0],
  ['Asia/Tokyo', -540],
  ['Pacific/Kiritimati', -840],
  ['Pacific/Pago_Pago', 660],
] as const)
  describe(`F16, aparência: aparelho em ${tz}`, () => {
    beforeAll(() => {
      process.env.TZ = tz;
      expect(new Date(Date.UTC(2027, 0, 1)).getTimezoneOffset(), `TZ=${tz} não pegou`).toBe(deslocamento);
    });

    for (const [dia, texto] of DIAS) it(`diaCurto: ${dia} → "${texto}"`, () => expect(diaCurto(dia)).toBe(texto));

    it('diaCurto: todos os dias de 2027 e de 2028 (bissexto)', () => {
      const errados: string[] = [];
      let dias = 0;
      for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2029, 0, 1); t += 864e5, dias++) {
        const d = new Date(t);
        const dia = d.toISOString().slice(0, 10);
        const certo = `${SEMANA[d.getUTCDay()]}, ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`;
        if (diaCurto(dia) !== certo) errados.push(`${dia}: ${diaCurto(dia)}`);
      }
      expect(dias).toBe(731);
      expect(errados).toEqual([]);
    });

    for (const [nome, inicio, fim, texto] of PERIODOS)
      it(`periodoPorExtenso: ${nome} → "${texto}"`, () => expect(periodoPorExtenso(inicio, fim)).toBe(texto));

    for (const [nome, reserva, texto] of DURACOES)
      it(`duracaoDaReserva: ${nome} → ${texto ?? 'null'}`, () => expect(duracaoDaReserva(reserva)).toBe(texto));

    for (const [nome, ms, texto] of FALTA)
      it(`C18: tempoAte: ${nome} → "${texto}"`, () => expect(tempoAte(ms)).toBe(texto));
  });

describe('F16, aparência: duracaoDaReserva por tipo', () => {
  for (const tipo of ['voo', 'trem', 'onibus', 'traslado', 'evento', 'atracao', 'restaurante', 'outro'])
    it(`${tipo} com início e fim tem duração`, () => expect(duracaoDaReserva(depois(90, tipo))).toBe('1 h 30 min'));
});
