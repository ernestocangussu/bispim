import { afterAll, describe, expect, it } from 'vitest';
import { localParaUtc } from '../../src/shared/reserva';

// F03, C6 e C7: `localParaUtc` (src/shared/reserva.ts, usada pelo servidor e pela tela) dá o mesmo resultado com
// qualquer fuso no computador. O Node relê process.env.TZ a cada troca.

const CASOS: [string, string, number | 'hora_inexistente' | null][] = [
  ['2027-01-14T22:00', 'America/Sao_Paulo', Date.UTC(2027, 0, 15, 1)],
  ['2027-01-15T11:00', 'Europe/Lisbon', Date.UTC(2027, 0, 15, 11)],
  ['2027-01-15T09:00', 'Europe/London', Date.UTC(2027, 0, 15, 9)],
  ['2027-01-15', 'Europe/Paris', Date.UTC(2027, 0, 14, 23)],
  ['2027-07-01T12:00', 'Europe/Lisbon', Date.UTC(2027, 6, 1, 11)],
  ['2027-03-28T01:30', 'Europe/London', 'hora_inexistente'],
  ['2027-10-31T01:30', 'Europe/London', Date.UTC(2027, 9, 31, 0, 30)],
  ['2027-02-30', 'Europe/London', null],
];
const original = process.env.TZ;
afterAll(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

describe('C6: fuso do computador', () => {
  // Deslocamento esperado de getTimezoneOffset() em 01/01/2027 (minutos, UTC menos local): prova que a troca
  // de TZ pegou de fato antes de medir localParaUtc.
  for (const [tz, deslocamento] of [
    ['UTC', 0],
    ['America/Sao_Paulo', 180],
    ['Asia/Tokyo', -540],
    ['Pacific/Kiritimati', -840],
    ['America/Los_Angeles', 480],
    ['Europe/London', 0],
  ] as const)
    it(`C6/C7: localParaUtc com TZ=${tz} dá o mesmo UTC`, () => {
      process.env.TZ = tz;
      expect(new Date(Date.UTC(2027, 0, 1)).getTimezoneOffset(), `TZ=${tz} não pegou`).toBe(deslocamento);
      for (const [local, fuso, esperado] of CASOS) expect(localParaUtc(local, fuso), `${local} ${fuso}`).toBe(esperado);
    });
});
